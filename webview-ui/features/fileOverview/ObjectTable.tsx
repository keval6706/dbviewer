import { Badge, Button, Group, Table, Text, Tooltip } from '@mantine/core';
import { IconEye, IconTable, IconTerminal2 } from '@tabler/icons-react';
import type { FileObjectEntry, RowCount } from '../../../src/shared/fileOverviewProtocol';

/** Left out of names, as in SQL. */
const MAIN_SCHEMA = 'main';

interface ObjectTableProps {
  readonly objects: readonly FileObjectEntry[];
  readonly counts: ReadonlyMap<string, RowCount>;
  readonly onOpen: (id: string) => void;
  readonly onQuery: (id: string) => void;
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
          <Table.Tr key={o.id}>
            <Table.Td>
              <Group gap={6} wrap="nowrap">
                {o.kind === 'view' ? <IconEye size={14} /> : <IconTable size={14} />}
                <Text size="sm" ff="monospace">{o.schema === MAIN_SCHEMA ? o.name : `${o.schema}.${o.name}`}</Text>
              </Group>
            </Table.Td>
            <Table.Td>
              <Badge size="sm" variant="light" color={o.kind === 'view' ? 'grape' : 'blue'}>{o.kind}</Badge>
            </Table.Td>
            <Table.Td style={{ textAlign: 'right' }}>
              <CountCell count={counts.get(o.id)} />
            </Table.Td>
            <Table.Td>
              <Group gap={4} justify="flex-end" wrap="nowrap">
                <Button size="compact-xs" variant="default" onClick={() => onOpen(o.id)}>Open</Button>
                <Button size="compact-xs" variant="subtle" leftSection={<IconTerminal2 size={12} />} onClick={() => onQuery(o.id)}>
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
