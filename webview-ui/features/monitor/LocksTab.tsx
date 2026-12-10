import { Alert, Badge, Group, ScrollArea, Stack, Table, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconArrowRight, IconInfoCircle } from '@tabler/icons-react';
import { Fragment } from 'react';
import type { LockSnapshot, SessionInfo } from '../../../src/shared/monitorProtocol';
import { formatSeconds, shortQuery } from './format';

interface LocksTabProps {
  readonly locks: LockSnapshot;
  readonly sessions: readonly SessionInfo[];
}

function SessionBadge({ id, session, color }: { id: number; session: SessionInfo | undefined; color: string }) {
  const title = session ? `${session.user}${session.database ? ` on ${session.database}` : ''}\n${session.query}` : `Session ${id}`;
  return (
    <Badge variant="light" color={color} title={title} style={{ textTransform: 'none' }}>
      {id}
      {session?.user ? ` · ${session.user}` : ''}
    </Badge>
  );
}

export function LocksTab({ locks, sessions }: LocksTabProps) {
  if (!locks.available) {
    return (
      <Alert m="sm" color="yellow" variant="light" icon={<IconInfoCircle size={18} />} title="Lock information unavailable">
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {locks.message}
        </Text>
      </Alert>
    );
  }
  const byId = new Map(sessions.map((s) => [s.id, s]));
  if (locks.edges.length === 0) {
    return (
      <Text size="sm" c="dimmed" p="md">
        No session is waiting for a lock. (Source: {locks.source})
      </Text>
    );
  }
  return (
    <ScrollArea style={{ flex: 1 }}>
      <Stack gap="md" p="sm">
        <div>
          <Title order={6} mb={4}>Head blockers</Title>
          <Text size="xs" c="dimmed" mb={6}>
            Sessions that hold up others without waiting themselves. Ending one usually clears everything behind it.
          </Text>
          <Group gap="xs">
            {locks.heads.map((h) => (
              <Group key={h.id} gap={4}>
                <SessionBadge id={h.id} session={byId.get(h.id)} color="red" />
                <Text size="xs">blocks {h.waiting}</Text>
              </Group>
            ))}
          </Group>
        </div>
        <div>
          <Title order={6} mb={4}>Chains (blocked → blocking)</Title>
          <Stack gap={4}>
            {locks.chains.map((chain, i) => (
              <Group key={i} gap={4} wrap="wrap">
                {chain.ids.map((id, j) => (
                  <Fragment key={j}>
                    {j > 0 && <IconArrowRight size={14} opacity={0.6} />}
                    <SessionBadge id={id} session={byId.get(id)} color={j === chain.ids.length - 1 ? 'red' : 'yellow'} />
                  </Fragment>
                ))}
                {chain.cycle && (
                  <Badge color="red" leftSection={<IconAlertTriangle size={12} />}>deadlock</Badge>
                )}
              </Group>
            ))}
          </Stack>
        </div>
        <div>
          <Title order={6} mb={4}>Waits</Title>
          <Table fz="xs" striped verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Blocked</Table.Th>
                <Table.Th>Blocking</Table.Th>
                <Table.Th>Waiting for</Table.Th>
                <Table.Th>Waiting</Table.Th>
                <Table.Th>Blocked query</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {locks.edges.map((e) => (
                <Table.Tr key={`${e.blockedId}-${e.blockingId}`}>
                  <Table.Td>{e.blockedId}</Table.Td>
                  <Table.Td>{e.blockingId}</Table.Td>
                  <Table.Td>{e.lock}</Table.Td>
                  <Table.Td>{formatSeconds(e.waitSeconds)}</Table.Td>
                  <Table.Td ff="monospace">{shortQuery(byId.get(e.blockedId)?.query ?? '').text}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
        <Text size="xs" c="dimmed">Source: {locks.source}. Cancel or terminate sessions from the Sessions tab.</Text>
      </Stack>
    </ScrollArea>
  );
}
