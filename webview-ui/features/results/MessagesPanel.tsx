import { Badge, Box, Group, ScrollArea, Stack, Text } from '@mantine/core';
import type { StatementMessages } from '../../../src/shared/protocol';
import type { ServerMessage } from '../../../src/shared/types';
import { ErrorCodes, ErrorDetailLines } from './ErrorDetail';

function timeOf(at: number): string {
  const d = new Date(at);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Badge colour by severity: warnings yellow, errors red, everything else (NOTICE, INFO, Note) blue. */
function colorOf(severity: string): string {
  const s = severity.toUpperCase();
  if (s.startsWith('WARN')) return 'yellow';
  if (s === 'ERROR' || s === 'FATAL' || s === 'PANIC') return 'red';
  return 'blue';
}

function MessageRow({ message }: { readonly message: ServerMessage }) {
  return (
    <Group gap={8} align="flex-start" wrap="nowrap">
      <Text size="xs" c="dimmed" ff="monospace" style={{ flexShrink: 0 }}>
        {timeOf(message.at)}
      </Text>
      <Badge size="xs" variant="light" color={colorOf(message.severity)} style={{ flexShrink: 0 }}>
        {message.severity}
      </Badge>
      <Box style={{ minWidth: 0 }}>
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {message.message}
          {message.code && (
            <Text span size="xs" c="dimmed">
              {' '}
              ({message.code})
            </Text>
          )}
        </Text>
        {message.detail && <Text size="xs" c="dimmed">Detail: {message.detail}</Text>}
        {message.hint && <Text size="xs" c="dimmed">Hint: {message.hint}</Text>}
      </Box>
    </Group>
  );
}

function shorten(sql: string): string {
  const oneLine = sql.replace(/\s+/g, ' ').trim();
  return oneLine.length > 120 ? `${oneLine.slice(0, 117)}…` : oneLine;
}

/** Server messages of the last run, grouped by statement, with each statement's error. */
export function MessagesPanel({ groups }: { readonly groups: readonly StatementMessages[] }) {
  const shown = groups.filter((g) => g.messages.length > 0 || g.error);
  if (shown.length === 0) {
    return (
      <Text size="sm" c="dimmed" p="md">
        The server sent no messages for the last run.
      </Text>
    );
  }
  return (
    <ScrollArea style={{ flex: 1, minHeight: 0 }}>
      <Stack gap="sm" p="sm">
        {shown.map((group) => (
          <Stack key={group.statement} gap={4}>
            <Text size="xs" fw={600} c="dimmed" ff="monospace" title={group.sql}>
              Statement {group.statement + 1}
              {group.title ? ` · ${group.title}` : ''}: {shorten(group.sql)}
            </Text>
            {group.messages.map((message, i) => (
              <MessageRow key={i} message={message} />
            ))}
            {group.error && (
              <Box pl="xs" style={{ borderLeft: '3px solid var(--vscode-errorForeground)' }}>
                <Group gap={8} wrap="nowrap">
                  <ErrorCodes detail={group.error} />
                  <Text size="sm" c="var(--vscode-errorForeground)" style={{ wordBreak: 'break-word' }}>
                    {group.error.message}
                  </Text>
                </Group>
                <ErrorDetailLines detail={group.error} />
              </Box>
            )}
          </Stack>
        ))}
      </Stack>
    </ScrollArea>
  );
}
