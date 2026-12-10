import { ScrollArea, Table, Text } from '@mantine/core';
import type { ParsedFileInfo } from '../../../src/shared/importProtocol';

const MAX_CELL_CHARS = 120;

function cell(value: string | null) {
  if (value === null) {
    return <Text span size="xs" c="dimmed" fs="italic">NULL</Text>;
  }
  return value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value;
}

/** The first rows of the file as parsed, before mapping. */
export function PreviewTable({ file }: { readonly file: ParsedFileInfo }) {
  if (file.totalRows === 0) {
    return <Text size="sm" c="dimmed">The file has no data rows.</Text>;
  }
  return (
    <ScrollArea.Autosize mah={260} type="auto">
      <Table striped withTableBorder withColumnBorders stickyHeader fz="xs" style={{ whiteSpace: 'nowrap' }}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>#</Table.Th>
            {file.columns.map((name, i) => (
              <Table.Th key={i}>{name}</Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {file.preview.map((row, r) => (
            <Table.Tr key={r}>
              <Table.Td c="dimmed">{r + 1}</Table.Td>
              {file.columns.map((_, c) => (
                <Table.Td key={c}>{cell(row[c] ?? null)}</Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </ScrollArea.Autosize>
  );
}
