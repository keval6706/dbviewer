import { Button, Group, Paper, ScrollArea, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { IconShieldCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import type { ServerInfo, SqliteFileInfo } from '../../../src/shared/monitorProtocol';
import { formatBytes, formatPercent, formatSeconds } from './format';

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Paper withBorder p="xs" radius="sm" bg="transparent">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text size="lg" fw={600}>{value}</Text>
      {hint && <Text size="xs" c="dimmed">{hint}</Text>}
    </Paper>
  );
}

function NameValueTable({ rows }: { rows: readonly { name: string; value: string }[] }) {
  return (
    <Table fz="xs" striped verticalSpacing={3} maw={720}>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.name}>
            <Table.Td>{r.name}</Table.Td>
            <Table.Td ff="monospace">{r.value}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export function ServerTab({ info, dialect }: { info: ServerInfo; dialect: 'postgres' | 'mysql' }) {
  const used = info.connectionsUsed ?? 0;
  const ratio = info.connectionsMax ? used / info.connectionsMax : null;
  return (
    <ScrollArea style={{ flex: 1 }}>
      <Stack gap="md" p="sm">
        <Text size="sm" ff="monospace">{info.version}</Text>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
          <Stat label="Uptime" value={formatSeconds(info.uptimeSeconds) || '—'} />
          <Stat
            label="Connections"
            value={`${used} / ${info.connectionsMax ?? '?'}`}
            hint={ratio !== null ? `${(ratio * 100).toFixed(0)} % used` : undefined}
          />
          <Stat
            label={dialect === 'postgres' ? 'Cache hit ratio' : 'Buffer pool hit ratio'}
            value={formatPercent(info.cacheHitRatio)}
            hint="Above 99 % is typical for a warm server"
          />
          <Stat label="Databases" value={info.databases.length} />
        </SimpleGrid>
        <div>
          <Title order={6} mb={4}>Database sizes</Title>
          <NameValueTable rows={info.databases.map((d) => ({ name: d.name, value: formatBytes(d.bytes) }))} />
        </div>
        <div>
          <Title order={6} mb={4}>{dialect === 'postgres' ? 'Counters and settings' : 'Status variables'}</Title>
          <NameValueTable rows={info.stats} />
        </div>
      </Stack>
    </ScrollArea>
  );
}

interface SqliteTabProps {
  readonly info: SqliteFileInfo;
  readonly integrity: { readonly ok: boolean; readonly messages: readonly string[] } | null;
  readonly checking: boolean;
  readonly onCheck: () => void;
}

export function SqliteTab({ info, integrity, checking, onCheck }: SqliteTabProps) {
  const rows = [
    { name: 'File', value: info.filePath },
    { name: 'Size', value: `${formatBytes(info.sizeBytes)} (${info.sizeBytes.toLocaleString()} bytes)` },
    { name: 'Modified', value: new Date(info.modified).toLocaleString() },
    { name: 'Page size', value: info.pageSize === null ? '—' : `${info.pageSize.toLocaleString()} bytes` },
    { name: 'Page count', value: info.pageCount === null ? '—' : info.pageCount.toLocaleString() },
    { name: 'Journal mode', value: info.journalMode },
    { name: 'WAL file', value: info.walBytes === null ? 'none' : formatBytes(info.walBytes) },
    { name: 'Text encoding', value: info.encoding },
    { name: 'User version', value: String(info.userVersion ?? '—') },
    { name: 'Last written by SQLite', value: info.sqliteVersion || '—' },
  ];
  return (
    <ScrollArea style={{ flex: 1 }}>
      <Stack gap="md" p="sm">
        <NameValueTable rows={rows} />
        <Group gap="sm">
          <Button size="xs" variant="default" leftSection={<IconShieldCheck size={14} />} loading={checking} onClick={onCheck}>
            Run integrity check
          </Button>
          {integrity && (
            <Text size="sm" c={integrity.ok ? 'teal' : 'red'}>
              {integrity.ok ? 'No problems found.' : `${integrity.messages.length} problem(s) found:`}
            </Text>
          )}
        </Group>
        {integrity && !integrity.ok && (
          <Text size="xs" ff="monospace" style={{ whiteSpace: 'pre-wrap' }}>
            {integrity.messages.join('\n')}
          </Text>
        )}
      </Stack>
    </ScrollArea>
  );
}
