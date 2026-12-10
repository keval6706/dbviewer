import { ActionIcon, Anchor, Badge, Box, Checkbox, Code, Group, Modal, ScrollArea, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { IconPlayerStop, IconPlugConnectedX, IconSearch } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { SessionAction, SessionInfo } from '../../../src/shared/monitorProtocol';
import type { Dialect } from '../../../src/shared/types';
import { formatSeconds, shortQuery } from './format';

interface Column {
  readonly label: string;
  readonly value: (s: SessionInfo) => string;
}

const PG_COLUMNS: readonly Column[] = [
  { label: 'PID', value: (s) => String(s.id) },
  { label: 'User', value: (s) => s.user },
  { label: 'Database', value: (s) => s.database },
  { label: 'Application', value: (s) => s.application },
  { label: 'Client', value: (s) => s.client },
  { label: 'State', value: (s) => s.state },
  { label: 'Wait event', value: (s) => s.waitEvent },
  { label: 'Query start', value: (s) => s.queryStart },
  { label: 'Duration', value: (s) => formatSeconds(s.durationSeconds) },
];

const MYSQL_COLUMNS: readonly Column[] = [
  { label: 'ID', value: (s) => String(s.id) },
  { label: 'User', value: (s) => s.user },
  { label: 'Host', value: (s) => s.client },
  { label: 'Database', value: (s) => s.database },
  { label: 'Command', value: (s) => s.command },
  { label: 'Time', value: (s) => formatSeconds(s.durationSeconds) },
  { label: 'State', value: (s) => s.state },
];

function isIdle(s: SessionInfo): boolean {
  return s.state.startsWith('idle') || s.command === 'Sleep' || s.command === 'Daemon';
}

function matches(s: SessionInfo, filter: string): boolean {
  if (!filter) return true;
  const needle = filter.toLowerCase();
  return [String(s.id), s.user, s.database, s.application, s.client, s.state, s.command, s.query].some((v) => v.toLowerCase().includes(needle));
}

interface SessionsTabProps {
  readonly dialect: Dialect;
  readonly sessions: readonly SessionInfo[];
  readonly readOnly: boolean;
  readonly onAction: (action: SessionAction, id: number) => void;
}

function Actions({ session, readOnly, onAction }: { session: SessionInfo; readOnly: boolean; onAction: SessionsTabProps['onAction'] }) {
  if (session.isSelf) {
    return (
      <Badge size="xs" variant="light" title="The Monitor's own session; it cannot be cancelled or terminated">
        this connection
      </Badge>
    );
  }
  const why = readOnly ? 'Not available on a read-only connection' : '';
  return (
    <Group gap={2} wrap="nowrap">
      <Tooltip label={why || 'Cancel query'}>
        <ActionIcon variant="subtle" size="sm" disabled={readOnly} aria-label="Cancel query" onClick={() => onAction('cancel', session.id)}>
          <IconPlayerStop size={14} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={why || 'Terminate session'}>
        <ActionIcon variant="subtle" color="red" size="sm" disabled={readOnly} aria-label="Terminate session" onClick={() => onAction('terminate', session.id)}>
          <IconPlugConnectedX size={14} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

export function SessionsTab({ dialect, sessions, readOnly, onAction }: SessionsTabProps) {
  const [filter, setFilter] = useState('');
  const [hideIdle, setHideIdle] = useState(false);
  const [expanded, setExpanded] = useState<SessionInfo | null>(null);
  const columns = dialect === 'postgres' ? PG_COLUMNS : MYSQL_COLUMNS;
  const queryLabel = dialect === 'postgres' ? 'Query' : 'Info';
  const visible = useMemo(
    () => sessions.filter((s) => matches(s, filter) && (!hideIdle || !isIdle(s))),
    [sessions, filter, hideIdle],
  );

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <Group gap="sm" px="sm" py={6}>
        <TextInput size="xs" w={260} placeholder="Filter sessions" leftSection={<IconSearch size={14} />} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
        <Checkbox size="xs" label="Hide idle" checked={hideIdle} onChange={(e) => setHideIdle(e.currentTarget.checked)} />
        <Text size="xs" c="dimmed">
          {visible.length} of {sessions.length} sessions
        </Text>
      </Group>
      <ScrollArea style={{ flex: 1 }}>
        <Table striped highlightOnHover stickyHeader fz="xs" verticalSpacing={4} horizontalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              {columns.map((c) => (
                <Table.Th key={c.label} style={{ whiteSpace: 'nowrap' }}>{c.label}</Table.Th>
              ))}
              <Table.Th>{queryLabel}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {visible.map((s) => {
              const query = shortQuery(s.query);
              return (
                <Table.Tr key={s.id}>
                  {columns.map((c) => (
                    <Table.Td key={c.label} style={{ whiteSpace: 'nowrap' }}>{c.value(s)}</Table.Td>
                  ))}
                  <Table.Td ff="monospace" style={{ minWidth: 240 }}>
                    {query.text}
                    {query.cut && (
                      <Anchor component="button" size="xs" ml={6} onClick={() => setExpanded(s)}>
                        expand
                      </Anchor>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Actions session={s} readOnly={readOnly} onAction={onAction} />
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        {visible.length === 0 && (
          <Text size="sm" c="dimmed" p="md">
            No sessions match.
          </Text>
        )}
      </ScrollArea>
      <Modal opened={expanded !== null} onClose={() => setExpanded(null)} size="xl" title={expanded ? `Session ${expanded.id}` : ''}>
        <Code block style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '60vh', overflow: 'auto' }}>
          {expanded?.query ?? ''}
        </Code>
      </Modal>
    </Box>
  );
}
