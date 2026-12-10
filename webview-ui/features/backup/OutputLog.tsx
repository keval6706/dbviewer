import { Alert, Anchor, Badge, Box, Button, Group, Loader, ScrollArea, Text } from '@mantine/core';
import { IconCircleCheck, IconCircleX, IconPlayerStop } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import type { BackupHostMessage } from '../../../src/shared/backupProtocol';

type Finished = Extract<BackupHostMessage, { type: 'finished' }>;

interface OutputLogProps {
  readonly running: boolean;
  readonly commandLine: string;
  readonly lines: readonly string[];
  readonly finished: Finished | null;
  readonly onCancel: () => void;
  readonly onReveal: (path: string) => void;
}

export const MAX_LOG_LINES = 5_000;

export function OutputLog({ running, commandLine, lines, finished, onCancel, onReveal }: OutputLogProps) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [lines.length]);

  if (!running && !finished && !commandLine) return null;
  return (
    <Box>
      <Group gap="xs" mb={6}>
        {running && (
          <>
            <Loader size={14} />
            <Text size="sm">Running…</Text>
            <Button size="compact-sm" variant="default" color="red" leftSection={<IconPlayerStop size={14} />} onClick={onCancel}>
              Cancel
            </Button>
          </>
        )}
        {finished && (
          <Group gap={6}>
            {finished.ok ? <IconCircleCheck size={16} color="var(--vscode-testing-iconPassed)" /> : <IconCircleX size={16} color="var(--vscode-testing-iconFailed)" />}
            <Text size="sm">{finished.message}</Text>
            {finished.exitCode !== null && <Badge variant="outline" size="xs">exit {finished.exitCode}</Badge>}
          </Group>
        )}
      </Group>
      {finished?.ok && finished.path && (
        <Alert variant="light" color="teal" py={6} mb={6}>
          <Text size="sm">
            {finished.mode === 'backup' ? 'Saved to ' : 'Restored '}
            <Anchor component="button" size="sm" onClick={() => onReveal(finished.path)}>
              {finished.path}
            </Anchor>
          </Text>
        </Alert>
      )}
      {commandLine && (
        <Text size="xs" c="dimmed" ff="monospace" mb={4} style={{ wordBreak: 'break-all' }}>
          $ {commandLine}
        </Text>
      )}
      <ScrollArea h={260} viewportRef={viewport} type="auto" style={{ border: '1px solid var(--vscode-panel-border)' }}>
        <Text component="pre" size="xs" ff="monospace" m={0} p={6} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {lines.length ? lines.join('\n') : running ? 'Waiting for output…' : 'No output.'}
        </Text>
      </ScrollArea>
    </Box>
  );
}
