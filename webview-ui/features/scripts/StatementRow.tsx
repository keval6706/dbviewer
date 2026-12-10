import { Box, Group, Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAlertCircle, IconCircleCheck, IconCircleDashed, IconPlayerSkipForward } from '@tabler/icons-react';
import type { ScriptStatement } from '../../../src/shared/scriptsProtocol';

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

function StatusIcon({ status }: { status: ScriptStatement['status'] }) {
  switch (status) {
    case 'running':
      return <Loader size={14} />;
    case 'ok':
      return <IconCircleCheck size={16} color="var(--vscode-testing-iconPassed, var(--mantine-color-green-6))" />;
    case 'error':
      return <IconAlertCircle size={16} color="var(--vscode-errorForeground, var(--mantine-color-red-6))" />;
    case 'skipped':
      return <IconPlayerSkipForward size={16} color="var(--vscode-disabledForeground)" />;
    default:
      return <IconCircleDashed size={16} color="var(--vscode-descriptionForeground)" />;
  }
}

/** "3 rows affected · 12 ms" style detail for a finished statement. */
function detail(statement: ScriptStatement): string {
  if (statement.status === 'pending') return '';
  if (statement.status === 'running') return 'Running…';
  if (statement.status === 'skipped') return 'Not run';
  const parts: string[] = [];
  if (statement.rowCount !== null) parts.push(`${statement.rowCount.toLocaleString()} row(s)`);
  else if (statement.affectedRows !== null && statement.status === 'ok') parts.push(`${statement.affectedRows.toLocaleString()} affected`);
  if (statement.durationMs !== null) parts.push(formatDuration(statement.durationMs));
  return parts.join(' · ');
}

function oneLine(sql: string): string {
  const text = sql.replace(/\s+/g, ' ').trim();
  return text.length > 200 ? `${text.slice(0, 197)}…` : text;
}

interface Props {
  readonly statement: ScriptStatement;
  readonly showFile: boolean;
  readonly onReveal: (index: number) => void;
}

export function StatementRow({ statement, showFile, onReveal }: Props) {
  const where = showFile ? `${statement.file}:${statement.line}` : `line ${statement.line}`;
  return (
    <Box px="sm" py={6} style={{ borderBottom: '1px solid var(--vscode-panel-border)' }}>
      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Box pt={2} w={18}>
          <StatusIcon status={statement.status} />
        </Box>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap="xs" wrap="nowrap" justify="space-between">
            <Tooltip label={statement.sql.length > 2000 ? `${statement.sql.slice(0, 2000)}…` : statement.sql} multiline maw={600} openDelay={500}>
              <Text size="sm" ff="var(--vscode-editor-font-family)" truncate="end">
                {oneLine(statement.sql)}
              </Text>
            </Tooltip>
            <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
              {detail(statement)}
            </Text>
          </Group>
          <UnstyledButton onClick={() => onReveal(statement.index)} aria-label={`Open ${where}`}>
            <Text size="xs" c="dimmed" td="underline">
              #{statement.index + 1} · {where}
            </Text>
          </UnstyledButton>
          {statement.error && (
            <Text size="xs" c="var(--vscode-errorForeground)" style={{ whiteSpace: 'pre-wrap' }} mt={2}>
              {statement.error}
            </Text>
          )}
        </Box>
      </Group>
    </Box>
  );
}
