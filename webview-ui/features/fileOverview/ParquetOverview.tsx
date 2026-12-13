import { Box, Button, Group, ScrollArea, Stack, Text, Title } from '@mantine/core';
import { IconFileExport, IconListTree, IconTable, IconTerminal2 } from '@tabler/icons-react';
import type { FileOverviewState } from '../../../src/shared/fileOverviewProtocol';
import { Header } from './Header';
import { PreviewTable } from './PreviewTable';
import { SchemaTable } from './SchemaTable';
import { send } from './send';

type ParquetState = Extract<FileOverviewState, { phase: 'parquet' }>;

function Facts({ state: { summary, columns, stats } }: { readonly state: ParquetState }) {
  const codecs = stats.status === 'done' ? stats.value.codecs.join(', ') || '—' : stats.status === 'loading' ? '…' : 'Unknown';
  const facts: readonly (readonly [string, string])[] = [
    ['Rows', summary.rows.toLocaleString()],
    ['Columns', columns.length.toLocaleString()],
    ['Row groups', summary.rowGroups.toLocaleString()],
    ['Compression', codecs],
    ['Written by', summary.createdBy || 'Not recorded'],
  ];
  return (
    <dl className="facts facts-row">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A Parquet file: its facts, the first rows and the schema. */
export function ParquetOverview({ state }: { readonly state: ParquetState }) {
  return (
    <Stack gap={0} h="100%">
      <Header file={state.file}>
        <Button size="xs" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'newQuery' })}>New query</Button>
        <Button size="xs" variant="default" leftSection={<IconTable size={14} />} onClick={() => send({ type: 'openObject' })}>Open data</Button>
        <Button size="xs" variant="default" leftSection={<IconFileExport size={14} />} onClick={() => send({ type: 'exportData' })}>Export…</Button>
        <Button size="xs" variant="default" leftSection={<IconListTree size={14} />} onClick={() => send({ type: 'showInConnections' })}>
          Show in Connections
        </Button>
      </Header>
      <ScrollArea style={{ flex: 1, minHeight: 0 }} type="auto">
        <Stack p="sm" gap="lg">
          <Facts state={state} />
          <Box component="section">
            <Group gap="xs" mb={6}>
              <Title order={5}>Preview</Title>
              {state.summary.rows > 0 && <Text size="xs" c="dimmed">The first rows. Open data shows them all.</Text>}
            </Group>
            <PreviewTable preview={state.preview} types={state.columns.map((c) => c.type)} />
          </Box>
          <Box component="section">
            <Title order={5} mb={6}>Schema</Title>
            <SchemaTable columns={state.columns} stats={state.stats} rows={state.summary.rows} />
          </Box>
        </Stack>
      </ScrollArea>
    </Stack>
  );
}
