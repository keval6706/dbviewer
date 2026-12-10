import { Alert, Badge, Box, Button, Group, Progress, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconCircleCheck, IconFile, IconFolder, IconPlayerStop, IconRefresh } from '@tabler/icons-react';
import { useState } from 'react';
import type { ScriptRunView, ScriptSummary, ScriptsHostMessage, ScriptsWebviewMessage } from '../../../src/shared/scriptsProtocol';
import { postMessage, useMessages } from '../../vscode';
import { formatDuration, StatementRow } from './StatementRow';

const send = (message: ScriptsWebviewMessage) => postMessage(message);

function reduce(run: ScriptRunView | null, message: ScriptsHostMessage): ScriptRunView | null {
  switch (message.type) {
    case 'run':
      return message.run;
    case 'statement':
      return run && { ...run, statements: run.statements.map((s) => (s.index === message.statement.index ? message.statement : s)) };
    case 'summary':
      return run && { ...run, summary: message.summary };
    default:
      return run;
  }
}

const PHASE_TITLES: Record<ScriptSummary['phase'], string> = {
  done: 'Finished',
  failed: 'Finished with errors',
  stopped: 'Stopped',
};

function SummaryAlert({ summary }: { summary: ScriptSummary }) {
  const ok = summary.phase === 'done';
  return (
    <Alert
      color={ok ? 'green' : summary.phase === 'stopped' ? 'yellow' : 'red'}
      icon={ok ? <IconCircleCheck size={18} /> : <IconAlertCircle size={18} />}
      title={`${PHASE_TITLES[summary.phase]} in ${formatDuration(summary.durationMs)}`}
    >
      {summary.message}
    </Alert>
  );
}

function Header({ run, running }: { run: ScriptRunView; running: boolean }) {
  const env = run.environment !== 'none' ? run.environment.toUpperCase() : null;
  return (
    <Group justify="space-between" wrap="nowrap">
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Text fw={600} truncate="end">
          {run.title}
        </Text>
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            {run.connectionName}
            {run.database ? ` / ${run.database}` : ''}
          </Text>
          {env && (
            <Badge size="xs" color={run.environment === 'production' ? 'red' : run.environment === 'staging' ? 'yellow' : 'gray'}>
              {env}
            </Badge>
          )}
          {run.options.transaction && <Badge size="xs" variant="light">One transaction</Badge>}
          <Badge size="xs" variant="light" color="gray">
            {run.options.stopOnError ? 'Stop on error' : 'Continue on error'}
          </Badge>
        </Group>
      </Stack>
      <Group gap="xs" wrap="nowrap">
        {running ? (
          <Button size="xs" color="red" leftSection={<IconPlayerStop size={14} />} onClick={() => send({ type: 'stop' })}>
            Stop
          </Button>
        ) : (
          <>
            <Button size="xs" leftSection={<IconRefresh size={14} />} onClick={() => send({ type: 'rerun' })}>
              Run again
            </Button>
            <Button size="xs" variant="default" leftSection={<IconFile size={14} />} onClick={() => send({ type: 'runFile' })}>
              Run file…
            </Button>
            <Button size="xs" variant="default" leftSection={<IconFolder size={14} />} onClick={() => send({ type: 'runFolder' })}>
              Run folder…
            </Button>
          </>
        )}
      </Group>
    </Group>
  );
}

function ProgressBar({ run }: { run: ScriptRunView }) {
  const total = run.statements.length;
  const done = run.statements.filter((s) => s.status !== 'pending' && s.status !== 'running').length;
  const failed = run.statements.filter((s) => s.status === 'error').length;
  return (
    <Stack gap={4}>
      <Progress.Root size="sm">
        <Progress.Section value={total ? ((done - failed) / total) * 100 : 0} color="green" />
        <Progress.Section value={total ? (failed / total) * 100 : 0} color="red" />
      </Progress.Root>
      <Text size="xs" c="dimmed">
        {done} of {total} statement(s){failed ? ` · ${failed} failed` : ''}
      </Text>
    </Stack>
  );
}

export function ScriptsView() {
  const [run, setRun] = useState<ScriptRunView | null>(null);
  const [idle, setIdle] = useState<string | null>(null);
  useMessages<ScriptsHostMessage>((message) => {
    if (message.type === 'idle') setIdle(message.message);
    setRun((current) => reduce(current, message));
  });

  if (!run) {
    return (
      <Stack p="md" gap="sm" align="flex-start">
        <Text c="dimmed">{idle ?? 'Loading…'}</Text>
        <Group gap="xs">
          <Button size="xs" leftSection={<IconFile size={14} />} onClick={() => send({ type: 'runFile' })}>
            Run file…
          </Button>
          <Button size="xs" variant="default" leftSection={<IconFolder size={14} />} onClick={() => send({ type: 'runFolder' })}>
            Run folder…
          </Button>
        </Group>
      </Stack>
    );
  }
  const running = run.summary === null;
  const showFile = new Set(run.statements.map((s) => s.file)).size > 1;
  return (
    <Stack h="100vh" gap={0}>
      <Stack p="sm" gap="sm" style={{ borderBottom: '1px solid var(--vscode-panel-border)' }}>
        <Header run={run} running={running} />
        <ProgressBar run={run} />
        {run.summary && <SummaryAlert summary={run.summary} />}
      </Stack>
      <Box style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {run.statements.map((statement) => (
          <StatementRow key={statement.index} statement={statement} showFile={showFile} onReveal={(index) => send({ type: 'reveal', index })} />
        ))}
      </Box>
    </Stack>
  );
}
