import { Alert, Button, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconFileText, IconInfoCircle, IconRefresh, IconTerminal2 } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import type { CsvFileInfo, CsvPage } from '../../../src/shared/csvViewerProtocol';
import type { ColumnInfo } from '../../../src/shared/types';
import { EMPTY_COLUMN_LAYOUT } from '../../grid/columnLayout';
import { hasSelectionStatus, SelectionStatus } from '../../grid/SelectionStatus';
import { Grid, type CellRange, type ColumnLayout, type GridRow } from '../../Grid';
import { isJsonText } from '../../jsonText';
import { JsonViewerDialog } from '../../JsonViewerDialog';
import { rowKeyAction } from '../inspector/keys';
import { RowInspector } from '../inspector/RowInspector';
import { formatBytes } from '../monitor/format';
import { CsvToolbar, separatorName } from './CsvToolbar';
import { type CsvFile, type CsvState, send, useCsvFile } from './useCsvFile';

/** Custom editor for CSV and TSV files: the rows as a table, read straight from the file. */
export function CsvViewerView() {
  const csv = useCsvFile();
  switch (csv.state.phase) {
    case 'loading':
      return (
        <Stack align="center" justify="center" h="100%" gap="xs">
          <Loader size="sm" />
          {csv.state.fileName && <Text size="sm" c="dimmed">Opening {csv.state.fileName}…</Text>}
        </Stack>
      );
    case 'failed':
      return <Failure state={csv.state} />;
    case 'ready':
      return <CsvTable csv={csv} file={csv.state.file} page={csv.state.page} />;
  }
}

function Failure({ state }: { readonly state: Extract<CsvState, { phase: 'failed' }> }) {
  return (
    <Stack p="lg" gap="md" maw={640}>
      <Title order={4} style={{ overflowWrap: 'anywhere' }}>{state.fileName}</Title>
      <Alert color="yellow" icon={<IconAlertCircle size={16} />}>
        <Text size="sm">{state.message}</Text>
      </Alert>
      <Group gap="xs">
        {state.canQuery && (
          <Button size="xs" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'queryWithDuckDB' })}>Query with DuckDB</Button>
        )}
        <Button size="xs" variant="default" leftSection={<IconFileText size={14} />} onClick={() => send({ type: 'openAsText' })}>Open with the text editor</Button>
        <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => send({ type: 'reload' })}>Try again</Button>
      </Group>
    </Stack>
  );
}

const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function summary(file: CsvFileInfo, page: CsvPage): string {
  const rows = page.query.search ? `${page.total.toLocaleString()} of ${plural(file.totalRows, 'row')}` : plural(file.totalRows, 'row');
  return [rows, plural(file.totalColumns, 'column'), formatBytes(file.sizeBytes), file.encoding, `${separatorName(file.delimiter)}-separated`].join(' · ');
}

function CsvTable({ csv, file, page }: { readonly csv: CsvFile; readonly file: CsvFileInfo; readonly page: CsvPage }) {
  const [layout, setLayout] = useState<ColumnLayout>(EMPTY_COLUMN_LAYOUT);
  const [range, setRange] = useState<CellRange | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [jsonCell, setJsonCell] = useState<{ readonly row: number; readonly col: number } | null>(null);
  const rows = useMemo(() => page.rows.map((cells, i): GridRow => ({ key: String(page.numbers[i]), cells, number: page.numbers[i] })), [page]);
  // Without a type, the row panel tells text and JSON apart by the value.
  const columnInfo = useMemo(
    () => file.columns.map((name, i): ColumnInfo => ({ name, dataType: file.columnTypes[i] ?? '', nullable: true, isPrimaryKey: false, defaultValue: null })),
    [file],
  );
  const { sort } = page.query;
  // Other rows are in place of the ones that were selected.
  useEffect(() => {
    setSelected(null);
    setInspecting(false);
    setJsonCell(null);
  }, [page]);

  const toggleSort = (name: string) => {
    const column = file.columns.indexOf(name);
    if (column === -1) return;
    const next = sort?.column !== column ? { column, descending: false } : sort.descending ? null : { column, descending: true };
    csv.ask({ sort: next, offset: 0 });
  };
  const inspect = (row: number | null) => {
    if (row === null || !rows[row]) return;
    setSelected(row);
    setInspecting(true);
  };
  const row = selected === null ? undefined : rows[selected];

  return (
    <Stack gap={0} h="100%">
      <CsvToolbar file={file} page={page} busy={csv.busy} layout={layout} onLayoutChange={setLayout} onQuery={csv.ask} onOptions={csv.setOptions} />
      {file.warning && (
        <Alert color="yellow" variant="light" radius={0} py={6} icon={<IconInfoCircle size={16} />}>
          <Text size="sm">{file.warning}</Text>
        </Alert>
      )}
      {csv.error && (
        <Alert color="red" variant="light" radius={0} py={6} icon={<IconAlertCircle size={16} />} withCloseButton onClose={csv.dismissError}>
          <Text size="sm">{csv.error}</Text>
        </Alert>
      )}
      {/* Always one line tall, so the grid never jumps while the user is clicking cells. */}
      <Text size="xs" c="dimmed" px="sm" py={4} truncate="end" component="div">
        {hasSelectionStatus(range) ? <SelectionStatus range={range} rows={rows} /> : summary(file, page)}
      </Text>
      {file.columns.length === 0 ? (
        <Text size="sm" c="dimmed" p="md">This file is empty.</Text>
      ) : (
        <Grid
          // Another page, search or order starts at the top; a reload of the same rows keeps its place.
          key={JSON.stringify([page.query, file.options])}
          columns={file.columns}
          columnTypes={file.columnTypes}
          rows={rows}
          sort={sort ? { column: file.columns[sort.column] ?? '', descending: sort.descending } : null}
          onSort={toggleSort}
          selectedRow={selected}
          onSelectRow={setSelected}
          onSelectionChange={setRange}
          onCellView={(r, col) => setJsonCell({ row: r, col })}
          onCellActivate={(r, col) => (isJsonText(rows[r]?.cells[col]) ? setJsonCell({ row: r, col }) : inspect(r))}
          onRowActivate={inspect}
          onKeyDown={(event, current) => {
            if (rowKeyAction(event, true) !== 'inspect') return;
            event.preventDefault();
            inspect(current?.top ?? selected);
          }}
          table={{ name: file.fileName.replace(/\.[^.]+$/, '') }}
          columnLayout={layout}
          onColumnLayoutChange={setLayout}
        />
      )}
      {page.total === 0 && file.columns.length > 0 && (
        <Text size="sm" c="dimmed" p="md" style={{ position: 'absolute', top: '40%', left: 0, right: 0, textAlign: 'center', pointerEvents: 'none' }}>
          {page.query.search ? 'No row contains this text.' : 'This file has a header but no rows.'}
        </Text>
      )}
      {row && (
        <RowInspector
          opened={inspecting}
          title={`Row ${row.number?.toLocaleString()}`}
          columns={file.columns}
          columnInfo={columnInfo}
          row={row.cells}
          onPrevious={selected ? () => setSelected(selected - 1) : undefined}
          onNext={selected !== null && selected < rows.length - 1 ? () => setSelected(selected + 1) : undefined}
          onClose={() => setInspecting(false)}
        />
      )}
      <JsonViewerDialog
        opened={jsonCell !== null}
        title={jsonCell ? file.columns[jsonCell.col] : ''}
        text={jsonCell ? String(rows[jsonCell.row]?.cells[jsonCell.col] ?? '') : ''}
        onClose={() => setJsonCell(null)}
      />
    </Stack>
  );
}
