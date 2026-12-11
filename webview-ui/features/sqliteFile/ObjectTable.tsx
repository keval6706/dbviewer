import { Badge, Button, Group, Table, Text, Tooltip } from '@mantine/core';
import { IconEye, IconTable, IconTerminal2 } from '@tabler/icons-react';
import type { RowCount, SqliteObjectEntry } from '../../../src/shared/sqliteFileProtocol';

interface ObjectTableProps {
  readonly objects: readonly SqliteObjectEntry[];
  readonly counts: ReadonlyMap<string, RowCount>;
  readonly onOpen: (name: string) => void;
  readonly onQuery: (name: string) => void;
}

function CountCell({ count }: { readonly count: RowCount | undefined }) {
  if (!count) return <Text size="sm" c="dimmed">…</Text>;
  if (count.status === 'done') return <Text size="sm">{count.rows.toLocaleString()}</Text>;
  const label = count.status === 'skipped' ? 'Not counted: counting took too long. Open the table to see its rows.' : count.message;
  return (
    <Tooltip label={label} multiline w={280}>
      <Text size="sm" c="dimmed">{count.status === 'skipped' ? 'not counted' : 'unknown'}</Text>
    </Tooltip>
  );
}

/** Tables and views of the database with their row counts and per-row actions. */
export function ObjectTable({ objects, counts, onOpen, onQuery }: ObjectTableProps) {
  return (
    <Table striped highlightOnHover verticalSpacing={4}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Name</Table.Th>
          <Table.Th>Kind</Table.Th>
          <Table.Th style={{ textAlign: 'right' }}>Rows</Table.Th>
          <Table.Th />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {objects.map((o) => (
          <Table.Tr key={o.name}>
            <Table.Td>
              <Group gap={6} wrap="nowrap">
                {o.kind === 'view' ? <IconEye size={14} /> : <IconTable size={14} />}
                <Text size="sm" ff="monospace">{o.name}</Text>
              </Group>
            </Table.Td>
            <Table.Td>
              <Badge size="sm" variant="light" color={o.kind === 'view' ? 'grape' : 'blue'}>{o.kind}</Badge>
            </Table.Td>
            <Table.Td style={{ textAlign: 'right' }}>
              <CountCell count={counts.get(o.name)} />
            </Table.Td>
            <Table.Td>
              <Group gap={4} justify="flex-end" wrap="nowrap">
                <Button size="compact-xs" variant="default" onClick={() => onOpen(o.name)}>Open</Button>
                <Button size="compact-xs" variant="subtle" leftSection={<IconTerminal2 size={12} />} onClick={() => onQuery(o.name)}>
                  New query
                </Button>
              </Group>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
