import { Loader, Table, Text } from '@mantine/core';
import type { Loadable, ParquetPreview } from '../../../src/shared/fileOverviewProtocol';
import type { CellValue } from '../../../src/shared/types';

const nullText = document.body.dataset.nullText || 'NULL';

function Cell({ value }: { readonly value: CellValue }) {
  if (value === null) return <span className="preview-null">{nullText}</span>;
  return <>{String(value)}</>;
}

const NUMERIC_TYPE = /^(?:U?(?:TINY|SMALL|BIG|HUGE)?INT(?:EGER)?|UINTEGER|FLOAT|DOUBLE|DECIMAL\(.*\))$/;

interface PreviewTableProps {
  readonly preview: Loadable<ParquetPreview>;
  /** Of every column in the file. Numbers are aligned to the right. */
  readonly types: readonly string[];
}

/** The first rows as text; values keep to one line. */
export function PreviewTable({ preview, types }: PreviewTableProps) {
  if (preview.status === 'loading') return <Loader size="xs" aria-label="Loading the first rows" />;
  if (preview.status === 'failed') {
    return <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>The first rows could not be read: {preview.message}</Text>;
  }
  const { columns, rows, totalColumns } = preview.value;
  if (rows.length === 0) return <Text size="sm" c="dimmed">This file has no rows.</Text>;
  const numeric = columns.map((_, i) => NUMERIC_TYPE.test(types[i] ?? '') || undefined);
  return (
    <>
      <div className="preview-scroll">
        <Table className="preview-table" striped withTableBorder verticalSpacing={3} horizontalSpacing="xs">
          <Table.Thead>
            <Table.Tr>{columns.map((name, i) => <Table.Th key={i} data-number={numeric[i]}>{name}</Table.Th>)}</Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row, r) => (
              <Table.Tr key={r}>
                {row.map((value, i) => (
                  <Table.Td key={i} title={value === null ? undefined : String(value)} data-number={numeric[i]}>
                    <Cell value={value} />
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </div>
      {columns.length < totalColumns && (
        <Text size="xs" c="dimmed" mt={4}>The first {columns.length} of {totalColumns.toLocaleString()} columns.</Text>
      )}
    </>
  );
}
