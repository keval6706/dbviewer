import { ActionIcon, Alert, Badge, Box, Button, Divider, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertCircle,
  IconArrowBackUp,
  IconChevronLeft,
  IconChevronRight,
  IconCode,
  IconDeviceFloppy,
  IconEye,
  IconLock,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTable,
  IconTransform,
  IconTrash,
} from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ForeignKeyLink, HostMessage, TablePage, TableQuery } from '../src/shared/protocol';
import type { CellValue } from '../src/shared/types';
import { CellEditor } from './CellEditor';
import {
  addInsert,
  EMPTY_EDITS,
  parseInput,
  pendingCount,
  removeInsert,
  setCell,
  setInsertCell,
  toggleDelete,
  toRowEdits,
  type PendingEdits,
} from './editState';
import { ExportMenu } from './ExportMenu';
import { FilterBar } from './FilterBar';
import { Grid, type CellRange, type GridRow } from './Grid';
import { hasSelectionStatus, SelectionStatus } from './grid/SelectionStatus';
import { PreviewDialog } from './PreviewDialog';
import { RowDrawer } from './RowDrawer';
import { editorKind } from './columnKinds';
import { isJsonText, parseJson } from './jsonText';
import { JsonViewerDialog } from './JsonViewerDialog';
import { AutoRefreshControl, useAutoRefresh, type AutoRefreshSeconds } from './features/inspector/AutoRefresh';
import { rowKeyAction } from './features/inspector/keys';
import { TableInspector } from './features/inspector/TableInspector';
import { TransposedView } from './features/inspector/TransposedView';
import { useTableActions } from './features/tableActions/useTableActions';
import { post, useHostMessages } from './vscode';

type Preview = { readonly statements: readonly string[]; readonly error: string | null } | null;

const BINARY = /bytea|blob|binary/i;
const ENV_COLOR = { development: 'green', staging: 'yellow', production: 'red' } as const;

function notify(kind: 'info' | 'success' | 'error', message: string): void {
  const color = kind === 'error' ? 'red' : kind === 'success' ? 'teal' : 'blue';
  notifications.show({ color, message, autoClose: kind === 'error' ? 8000 : 4000 });
}

/** After an auto-refresh the selected row stays selected if it still exists; any other load clears it. */
function keptSelection(keep: boolean, rowCount: number) {
  return (current: number | null): number | null => (keep && current !== null && current < rowCount ? current : null);
}

function useTableState() {
  const [page, setPage] = useState<TablePage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<PendingEdits>(EMPTY_EDITS);
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  /** A query the host asked to show (e.g. a followed foreign key); applied through load(). */
  const [requestedQuery, setRequestedQuery] = useState<{ query: TableQuery } | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState(0);
  /** Set by auto-refresh so the reloaded page keeps the selected row. */
  const keepSelection = useRef(false);

  useHostMessages((message: HostMessage) => {
    switch (message.type) {
      case 'tablePage':
        setPage(message.page);
        setLoadError(null);
        setEdits(EMPTY_EDITS);
        setEditing(null);
        setSelected(keptSelection(keepSelection.current, message.page.result.rows.length));
        keepSelection.current = false;
        setLastLoadedAt(Date.now());
        setBusy(false);
        break;
      case 'tableError':
        keepSelection.current = false;
        setLoadError(message.error);
        setBusy(false);
        break;
      case 'savedFilters':
        // Only the saved list changed: keep the rows and any unsaved edits.
        setPage((p) => (p ? { ...p, savedFilters: message.filters } : p));
        break;
      case 'applyQuery':
        setRequestedQuery({ query: message.query });
        break;
      case 'editPreview':
        setPreview({ statements: message.statements, error: message.error });
        break;
      case 'editApplied':
        setSaving(false);
        if (message.ok) {
          setPreview(null);
          notify('success', message.message);
        } else {
          setPreview((p) => ({ statements: p?.statements ?? [], error: message.message }));
        }
        break;
      default:
        break;
    }
  });

  return {
    page, loadError, setLoadError, edits, setEdits, editing, setEditing,
    selected, setSelected, preview, setPreview, busy, setBusy, saving, setSaving,
    requestedQuery, setRequestedQuery, lastLoadedAt, keepSelection,
  };
}

export function TableView() {
  const s = useTableState();
  const [drawer, setDrawer] = useState<{ mode: 'new' } | { mode: 'edit'; row: number } | null>(null);
  const [jsonCell, setJsonCell] = useState<{ row: number; col: number } | null>(null);
  const [inspected, setInspected] = useState<number | null>(null);
  const [transposed, setTransposed] = useState(false);
  const [autoSeconds, setAutoSeconds] = useState<AutoRefreshSeconds>(0);
  const [filterOverlay, setFilterOverlay] = useState(false);
  const [selectedRange, setSelectedRange] = useState<CellRange | null>(null);
  const { page, edits, editing } = s;

  const columns = useMemo(() => page?.result.columns ?? [], [page]);
  const editable = Boolean(page && page.readOnlyReason === null);
  const loadedRows = page?.result.rows.length ?? 0;
  const count = pendingCount(edits);

  const rows: GridRow[] = useMemo(() => {
    if (!page) return [];
    const existing = page.result.rows.map((cells, i): GridRow => {
      const changes = edits.updates[i] ?? {};
      const defaults = edits.updateDefaults[i] ?? [];
      return {
        key: `r${i}`,
        cells: columns.map((c, ci) => (c in changes ? changes[c] : cells[ci])),
        state: edits.deletes.includes(i) ? 'deleted' : undefined,
        changed: new Set(columns.flatMap((c, ci) => (c in changes || defaults.includes(c) ? [ci] : []))),
        defaults: defaults.length ? new Set(columns.flatMap((c, ci) => (defaults.includes(c) ? [ci] : []))) : undefined,
      };
    });
    const inserted = edits.inserts.map((values, i): GridRow => ({
      key: `n${i}`,
      cells: columns.map((c) => (c in values ? values[c] : null)),
      state: 'inserted',
      changed: new Set(columns.flatMap((c, ci) => (c in values ? [ci] : []))),
      defaults: new Set(columns.flatMap((c, ci) => (c in values ? [] : [ci]))),
    }));
    return [...existing, ...inserted];
  }, [page, edits, columns]);

  const pausedReason =
    count > 0 ? 'there are unsaved changes'
    : s.busy || s.saving ? 'a load is in progress'
    : editing || jsonCell || drawer || s.preview || inspected !== null || filterOverlay ? 'an editor or dialog is open'
    : null;

  useAutoRefresh({
    seconds: autoSeconds,
    pausedReason: page ? pausedReason : 'the table is not loaded',
    lastLoadedAt: s.lastLoadedAt,
    reload: () => {
      if (!page) return;
      s.keepSelection.current = true;
      s.setBusy(true);
      post({ type: 'loadPage', offset: page.offset, sort: page.sort, query: page.query });
    },
  });

  // The inspected row can disappear when the page reloads with fewer rows.
  useEffect(() => {
    if (inspected !== null && inspected >= rows.length) setInspected(null);
  }, [rows, inspected]);

  const inspect = (row: number | null) => {
    if (row === null || row >= rows.length) return;
    s.setSelected(row);
    setInspected(row);
  };

  const onGridKey = (vertical: boolean) => (event: KeyboardEvent<HTMLDivElement>) => {
    const action = rowKeyAction(event, vertical);
    // The grid moves its own active cell with the arrow keys; only the transposed view needs row stepping here.
    if (!action || (vertical && action !== 'inspect')) return;
    event.preventDefault();
    const current = s.selected;
    if (action === 'inspect') {
      inspect(current);
    } else if (rows.length > 0) {
      const next = current === null ? 0 : action === 'next' ? Math.min(rows.length - 1, current + 1) : Math.max(0, current - 1);
      s.setSelected(next);
    }
  };

  const load = (offset: number, sort = page?.sort ?? null, query: TableQuery | undefined = page?.query) => {
    if (count > 0) {
      notify('info', 'Save or discard your changes before loading other rows.');
      return;
    }
    s.setBusy(true);
    post({ type: 'loadPage', offset, sort, query });
  };

  // Apply a query the host asked for, through load() so pending edits are never discarded.
  useEffect(() => {
    if (!s.requestedQuery) return;
    s.setRequestedQuery(null);
    load(0, page?.sort ?? null, s.requestedQuery.query);
  }, [s.requestedQuery]);

  /** Foreign key per column index, for cells that link to the referenced row. */
  const links = useMemo(() => {
    const map = new Map<number, ForeignKeyLink>();
    for (const fk of page?.foreignKeys ?? []) {
      for (const column of fk.columns) {
        const index = columns.indexOf(column);
        if (index >= 0 && !map.has(index)) map.set(index, fk);
      }
    }
    return map;
  }, [page, columns]);

  const followLink = (row: number, col: number) => {
    const fk = links.get(col);
    const cells = page?.result.rows[row];
    if (!fk || !cells) return;
    const values = fk.columns.map((c) => cells[columns.indexOf(c)] ?? null);
    if (values.some((v) => v === null)) {
      notify('info', 'This row does not point to another row (the key is NULL).');
      return;
    }
    // A self-reference reloads this tab, which would discard the unsaved edits.
    if (count > 0 && page && fk.refTable === page.table.name && fk.refSchema === page.table.schema) {
      notify('info', 'Save or discard your changes first.');
      return;
    }
    post({ type: 'followForeignKey', name: fk.name, values });
  };

  const columnInfo = (col: number) => page?.columns.find((c) => c.name === columns[col]);
  const columnTypes = useMemo(() => columns.map((name) => page?.columns.find((c) => c.name === name)?.dataType), [page, columns]);

  const commit = (row: number, col: number, text: string | null | undefined) => {
    s.setEditing(null);
    const name = columns[col];
    const hint = columnInfo(col);
    if (row >= loadedRows) {
      const value = text === undefined ? undefined : text === null ? null : parseInput(text, undefined, hint);
      s.setEdits((e) => setInsertCell(e, row - loadedRows, name, value));
      return;
    }
    if (text === undefined || !page) return;
    const original = page.result.rows[row][col];
    const value: CellValue = text === null ? null : parseInput(text, original, hint);
    s.setEdits((e) => setCell(e, row, name, value, original));
  };

  const renderEditor = (row: number, col: number) => {
    if (!editing || editing.row !== row || editing.col !== col) return null;
    const column = columnInfo(col) ?? { name: columns[col], dataType: '', nullable: true, isPrimaryKey: false, defaultValue: null };
    return (
      <CellEditor
        column={column}
        value={rows[row]?.defaults?.has(col) ? undefined : rows[row]?.cells[col]}
        allowDefault={row >= loadedRows}
        onCommit={(text) => commit(row, col, text)}
        onCancel={() => s.setEditing(null)}
      />
    );
  };

  const activate = (row: number, col: number) => {
    if (!editable || rows[row]?.state === 'deleted') return;
    if (BINARY.test(columnInfo(col)?.dataType ?? '')) {
      notify('info', 'Binary columns cannot be edited here.');
      return;
    }
    // JSON gets the full viewer, with an Edit tab, instead of the small popover.
    const info = columnInfo(col);
    if ((info && editorKind(info) === 'json') || isJsonText(rows[row]?.cells[col])) {
      setJsonCell({ row, col });
      return;
    }
    s.setEditing({ row, col });
  };

  /** Applies the drawer's fields as pending edits: a new insert, or changes to an existing row. */
  const saveRow = (values: Readonly<Record<string, string | null>>) => {
    if (!page || !drawer) return;
    const hintFor = (name: string) => page.columns.find((c) => c.name === name);
    if (drawer.mode === 'new') {
      s.setEdits((e) => {
        let next = addInsert(e);
        const index = next.inserts.length - 1;
        for (const [name, text] of Object.entries(values)) {
          next = setInsertCell(next, index, name, text === null ? null : parseInput(text, undefined, hintFor(name)));
        }
        return next;
      });
    } else {
      const rowIndex = drawer.row;
      s.setEdits((e) =>
        Object.entries(values).reduce((acc, [name, text]) => {
          const original = page.result.rows[rowIndex][columns.indexOf(name)];
          return setCell(acc, rowIndex, name, text === null ? null : parseInput(text, original, hintFor(name)), original);
        }, e),
      );
    }
    setDrawer(null);
  };

  const editRow = (row: number) => {
    if (editable && row < loadedRows && rows[row]?.state !== 'deleted') {
      s.setSelected(row);
      setDrawer({ mode: 'edit', row });
    }
  };

  const toggleSort = (column: string) => {
    const current = page?.sort;
    const next = current?.column !== column ? { column, descending: false } : current.descending ? null : { column, descending: true };
    load(0, next);
  };

  const deleteSelected = () => {
    const selected = s.selected;
    if (selected === null) return;
    if (selected >= loadedRows) {
      s.setEdits((e) => removeInsert(e, selected - loadedRows));
      s.setSelected(null);
    } else {
      s.setEdits((e) => toggleDelete(e, selected));
    }
  };

  const currentRowEdits = () => (page ? toRowEdits(edits, page.result.rows, columns, page.keyColumns) : []);

  const tableActions = useTableActions({
    page,
    columns,
    rows,
    edits,
    setEdits: s.setEdits,
    editable,
    onQuery: (query) => load(0, page?.sort ?? null, query),
    onRowsDropped: () => s.setSelected(null),
    notify,
  });

  if (!page) {
    return s.loadError ? (
      <Box p="md">
        <Alert color="red" variant="light" icon={<IconAlertCircle size={18} />} title="Could not open the table">
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {s.loadError}
          </Text>
          <Button mt="sm" size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => load(0, null)}>
            Try again
          </Button>
        </Alert>
      </Box>
    ) : (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  const end = page.offset + loadedRows;
  const hasNext = page.total === null ? loadedRows === page.pageSize : end < page.total;
  const title = page.table.schema === 'main' ? page.table.name : `${page.table.schema}.${page.table.name}`;
  const selectedDeleted = s.selected !== null && edits.deletes.includes(s.selected);
  const range = loadedRows === 0 ? 'No rows' : `${(page.offset + 1).toLocaleString()}–${end.toLocaleString()}`;

  return (
    <Stack gap={0} h="100%">
      <Group gap="xs" px="sm" py={6} className="toolbar" wrap="wrap">
        <Group gap={6} wrap="nowrap">
          <IconTable size={16} />
          <Text fw={600} size="sm" truncate="end" maw={280} title={title}>
            {title}
          </Text>
          {page.environment !== 'none' && (
            <Tooltip label={`Connection: ${page.connectionName}`}>
              <Badge variant={page.environment === 'production' ? 'filled' : 'light'} color={ENV_COLOR[page.environment]}>
                {page.environment === 'production' ? 'PRODUCTION' : page.environment}
              </Badge>
            </Tooltip>
          )}
          {page.readOnlyReason && (
            <Tooltip label={page.readOnlyReason} multiline w={260}>
              <Badge variant="light" color="gray" leftSection={<IconLock size={10} />}>
                Read-only
              </Badge>
            </Tooltip>
          )}
        </Group>
        <Divider orientation="vertical" />
        <Group gap={4} wrap="nowrap">
          <Tooltip label="Previous page">
            <ActionIcon variant="subtle" aria-label="Previous page" disabled={s.busy || page.offset === 0} onClick={() => load(Math.max(0, page.offset - page.pageSize))}>
              <IconChevronLeft size={16} />
            </ActionIcon>
          </Tooltip>
          <Text size="sm" c="dimmed" miw={110} ta="center">
            {range}
            {page.total !== null ? ` of ${page.total.toLocaleString()}` : ''}
          </Text>
          <Tooltip label="Next page">
            <ActionIcon variant="subtle" aria-label="Next page" disabled={s.busy || !hasNext} onClick={() => load(page.offset + page.pageSize)}>
              <IconChevronRight size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Reload">
            <ActionIcon variant="subtle" aria-label="Reload" loading={s.busy} onClick={() => load(page.offset)}>
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {editable && (
          <>
            <Divider orientation="vertical" />
            <Button size="compact-sm" variant="default" leftSection={<IconPlus size={14} />} onClick={() => setDrawer({ mode: 'new' })}>
              Add row
            </Button>
            <Button
              size="compact-sm"
              variant="default"
              leftSection={<IconPencil size={14} />}
              disabled={s.selected === null || s.selected >= loadedRows || selectedDeleted}
              onClick={() => s.selected !== null && editRow(s.selected)}
            >
              Edit row
            </Button>
            <Button
              size="compact-sm"
              variant="default"
              disabled={s.selected === null}
              leftSection={selectedDeleted ? <IconArrowBackUp size={14} /> : <IconTrash size={14} />}
              onClick={deleteSelected}
            >
              {selectedDeleted ? 'Undo delete' : 'Delete row'}
            </Button>
          </>
        )}
        <Divider orientation="vertical" />
        <Tooltip label="Show the selected row vertically (Space or Enter)">
          <Button size="compact-sm" variant="default" leftSection={<IconEye size={14} />} disabled={s.selected === null} onClick={() => inspect(s.selected)}>
            Inspect
          </Button>
        </Tooltip>
        <Tooltip label={transposed ? 'Back to the editable grid' : 'Show rows as columns (read-only)'}>
          <Button
            size="compact-sm"
            variant={transposed ? 'light' : 'default'}
            leftSection={<IconTransform size={14} />}
            aria-pressed={transposed}
            onClick={() => {
              setTransposed((t) => !t);
              s.setEditing(null);
            }}
          >
            Transpose
          </Button>
        </Tooltip>
        <AutoRefreshControl seconds={autoSeconds} onChange={setAutoSeconds} pausedReason={pausedReason} lastLoadedAt={s.lastLoadedAt} />
        <Box style={{ flex: 1 }} />
        {count > 0 && (
          <Group gap={6} wrap="nowrap">
            <Badge variant="filled" color="yellow" c="dark">
              {count} unsaved
            </Badge>
            <Button size="compact-sm" variant="default" onClick={() => s.setEdits(EMPTY_EDITS)}>
              Discard
            </Button>
            <Button size="compact-sm" leftSection={<IconDeviceFloppy size={14} />} onClick={() => post({ type: 'previewEdits', edits: currentRowEdits() })}>
              Review &amp; save
            </Button>
          </Group>
        )}
        <Tooltip label="Open a SQL editor for this table">
          <Button size="compact-sm" variant="default" leftSection={<IconCode size={14} />} onClick={() => post({ type: 'openQuery' })}>
            Query
          </Button>
        </Tooltip>
        <ExportMenu compact onExport={(format) => post({ type: 'export', format, resultIndex: 0 })} />
      </Group>
      {s.loadError && (
        <Alert color="red" variant="light" radius={0} icon={<IconAlertCircle size={16} />} withCloseButton onClose={() => s.setLoadError(null)}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {s.loadError}
          </Text>
        </Alert>
      )}
      <FilterBar
        columns={page.columns}
        query={page.query}
        saved={page.savedFilters}
        disabled={s.busy}
        onChange={(query) => load(0, page.sort, query)}
        onSave={(name, query) => post({ type: 'saveFilter', name, query })}
        onDeleteSaved={(name) => post({ type: 'deleteFilter', name })}
        onOverlayChange={setFilterOverlay}
      />
      {/* Always one line tall, so the grid never jumps while the user is clicking cells. */}
      <Text size="xs" c="dimmed" px="sm" py={4} truncate="end" component="div">
        {!transposed && hasSelectionStatus(selectedRange) ? (
          <SelectionStatus range={selectedRange} rows={rows} />
        ) : transposed
          ? 'Transposed view (read-only): each column is a row of this page. Double-click a row header to inspect it.'
          : !editable
          ? 'This table is read-only.'
          : count === 0
            ? 'Double-click a cell to edit it, or a row number to edit the whole row. Nothing is saved until you review the changes.'
            : `${count} unsaved change${count === 1 ? '' : 's'}. Use Review & save to see the exact SQL before anything is written.`}
      </Text>
      {transposed ? (
        <TransposedView
          columns={columns}
          rows={rows}
          rowNumberOffset={page.offset}
          selectedRow={s.selected}
          onSelectRow={s.setSelected}
          onInspect={inspect}
          onKeyDown={onGridKey(false)}
        />
      ) : (
      <Grid
        columns={columns}
        columnTypes={columnTypes}
        rows={rows}
        rowNumberOffset={page.offset}
        sort={page.sort}
        onSort={toggleSort}
        selectedRow={s.selected}
        onSelectRow={s.setSelected}
        onSelectionChange={setSelectedRange}
        dialect={page.dialect}
        table={page.table}
        renderEditor={renderEditor}
        onCellActivate={activate}
        onRowActivate={editRow}
        onCellView={(row, col) => setJsonCell({ row, col })}
        links={links}
        onFollowLink={followLink}
        contextMenuItems={tableActions.menuItems}
        onKeyDown={(event, range) => {
          tableActions.onKeyDown(event, range);
          if (!event.defaultPrevented) onGridKey(true)(event);
        }}
      />
      )}
      {inspected !== null && (
        <TableInspector
          page={page}
          rows={rows}
          index={inspected}
          onNavigate={inspect}
          onClose={() => setInspected(null)}
        />
      )}
      <JsonViewerDialog
        opened={jsonCell !== null}
        title={jsonCell ? columns[jsonCell.col] : ''}
        dataType={jsonCell ? columnInfo(jsonCell.col)?.dataType : undefined}
        text={jsonCell ? String(rows[jsonCell.row]?.cells[jsonCell.col] ?? '') : ''}
        onClose={() => setJsonCell(null)}
        onSave={
          jsonCell && editable && rows[jsonCell.row]?.state !== 'deleted'
            ? (text) => {
                const { row, col } = jsonCell;
                const current = rows[row]?.cells[col];
                const unchanged = typeof current === 'string' && JSON.stringify(parseJson(current)?.value) === text;
                if (!unchanged) commit(row, col, text);
                setJsonCell(null);
              }
            : undefined
        }
      />
      <RowDrawer
        opened={drawer !== null}
        row={drawer?.mode === 'edit' ? rows[drawer.row]?.cells : undefined}
        columns={columns.map((name) => page.columns.find((c) => c.name === name) ?? { name, dataType: '', nullable: true, isPrimaryKey: false, defaultValue: null })}
        tableName={title}
        onClose={() => setDrawer(null)}
        onSave={saveRow}
      />
      <PreviewDialog
        opened={s.preview !== null}
        statements={s.preview?.statements ?? []}
        error={s.preview?.error ?? null}
        busy={s.saving}
        onCancel={() => s.setPreview(null)}
        onReload={() => {
          s.setPreview(null);
          s.setEdits(EMPTY_EDITS);
          s.setBusy(true);
          post({ type: 'loadPage', offset: page.offset, sort: page.sort });
        }}
        onApply={() => {
          s.setSaving(true);
          post({ type: 'applyEdits', edits: currentRowEdits() });
        }}
      />
    </Stack>
  );
}
