import { Anchor, Table, Text } from '@mantine/core';
import { useState } from 'react';
import type { Loadable, ParquetColumn, ParquetStats } from '../../../src/shared/fileOverviewProtocol';
import { formatBytes } from '../monitor/format';

/** Longer types, which nested columns have, start folded. */
const LONG_TYPE = 90;

function TypeCell({ type }: { readonly type: string }) {
  const [open, setOpen] = useState(false);
  const long = type.length > LONG_TYPE;
  return (
    <Text size="sm" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
      {long && !open ? `${type.slice(0, LONG_TYPE)}…` : type}
      {long && (
        <>
          {' '}
          <Anchor component="button" type="button" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Show less' : 'Show all'}
          </Anchor>
        </>
      )}
    </Text>
  );
}

function nullsText(count: number | null | undefined, rows: number): string {
  if (count === null || count === undefined) return '—';
  const share = rows > 0 && count > 0 ? ` (${count === rows ? 100 : Math.min(99.9, (count / rows) * 100).toFixed(1)}%)` : '';
  return `${count.toLocaleString()}${share}`;
}

interface SchemaTableProps {
  readonly columns: readonly ParquetColumn[];
  readonly stats: Loadable<ParquetStats>;
  readonly rows: number;
}

/** Columns with their type and what the file's metadata says about them. */
export function SchemaTable({ columns, stats, rows }: SchemaTableProps) {
  const figures = stats.status === 'done' ? stats.value.columns : undefined;
  const missing = stats.status === 'loading' ? '…' : '—';
  return (
    <>
      <div className="schema-scroll">
        <Table striped verticalSpacing={4} miw={520}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Column</Table.Th>
              <Table.Th>Type</Table.Th>
              <Table.Th>Nullable</Table.Th>
              <Table.Th ta="right">Nulls</Table.Th>
              <Table.Th ta="right" style={{ whiteSpace: 'nowrap' }}>Compressed size</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {columns.map((column, i) => (
              <Table.Tr key={i}>
                <Table.Td><Text size="sm" ff="monospace" style={{ overflowWrap: 'break-word' }}>{column.name}</Text></Table.Td>
                <Table.Td><TypeCell type={column.type} /></Table.Td>
                <Table.Td><Text size="sm" c={column.nullable ? undefined : 'dimmed'}>{column.nullable ? 'Yes' : 'No'}</Text></Table.Td>
                <Table.Td ta="right"><Text size="sm" style={{ whiteSpace: 'nowrap' }}>{figures ? nullsText(figures[i]?.nullCount, rows) : missing}</Text></Table.Td>
                <Table.Td ta="right"><Text size="sm" style={{ whiteSpace: 'nowrap' }}>{figures ? formatBytes(figures[i]?.compressedBytes ?? null) : missing}</Text></Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </div>
      {stats.status === 'failed' && <Text size="xs" c="dimmed" mt={4}>Sizes and null counts could not be read: {stats.message}</Text>}
    </>
  );
}
