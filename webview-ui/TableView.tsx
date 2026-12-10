import { useMemo, useState } from 'react';
import type { HostMessage, TablePage } from '../src/shared/protocol';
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
import { Grid, type GridRow } from './Grid';
import { PreviewDialog } from './PreviewDialog';
import { post, useHostMessages } from './vscode';

type Status = { readonly kind: 'error' | 'success' | 'info'; readonly text: string } | null;
type Preview = { readonly statements: readonly string[]; readonly error: string | null } | null;

const BINARY = /bytea|blob|binary/i;

export function TableView() {
  const [page, setPage] = useState<TablePage | null>(null);
  const [edits, setEdits] = useState<PendingEdits>(EMPTY_EDITS);
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(true);

  useHostMessages((message: HostMessage) => {
    switch (message.type) {
      case 'tablePage':
        setPage(message.page);
        setEdits(EMPTY_EDITS);
        setEditing(null);
        setSelected(null);
        setBusy(false);
        break;
      case 'tableError':
        setStatus({ kind: 'error', text: message.error });
        setBusy(false);
        break;
      case 'editPreview':
        setPreview({ statements: message.statements, error: message.error });
        break;
      case 'editApplied':
        setStatus({ kind: message.ok ? 'success' : 'error', text: message.message });
        if (message.ok) setPreview(null);
        else setPreview((p) => (p ? { ...p, error: message.message } : p));
        setBusy(false);
        break;
      default:
        break;
    }
  });

  const columns = useMemo(() => page?.result.columns ?? [], [page]);
  const editable = Boolean(page && page.readOnlyReason === null);
  const loadedRows = page?.result.rows.length ?? 0;
  const count = pendingCount(edits);

  const rows: GridRow[] = useMemo(() => {
    if (!page) return [];
    const existing = page.result.rows.map((cells, i): GridRow => {
      const changes = edits.updates[i] ?? {};
      const merged = columns.map((c, ci) => (c in changes ? changes[c] : cells[ci]));
      return {
        key: `r${i}`,
        cells: merged,
        state: edits.deletes.includes(i) ? 'deleted' : undefined,
        changed: new Set(columns.flatMap((c, ci) => (c in changes ? [ci] : []))),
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

  const load = (offset: number, sort = page?.sort ?? null) => {
    // Webviews cannot show confirm() dialogs, so block paging until changes are saved or discarded.
    if (count > 0) {
      setStatus({ kind: 'info', text: 'Save or discard your changes before loading other rows.' });
      return;
    }
    setBusy(true);
    setStatus(null);
    post({ type: 'loadPage', offset, sort });
  };

  const columnInfo = (col: number) => page?.columns.find((c) => c.name === columns[col]);

  const commit = (row: number, col: number, text: string | null | undefined) => {
    setEditing(null);
    const name = columns[col];
    const hint = columnInfo(col);
    if (row >= loadedRows) {
      const value = text === undefined ? undefined : text === null ? null : parseInput(text, undefined, hint);
      setEdits((e) => setInsertCell(e, row - loadedRows, name, value));
      return;
    }
    if (text === undefined || !page) return;
    const original = page.result.rows[row][col];
    const value: CellValue = text === null ? null : parseInput(text, original, hint);
    setEdits((e) => setCell(e, row, name, value, original));
  };

  const renderEditor = (row: number, col: number) => {
    if (!editing || editing.row !== row || editing.col !== col) return null;
    const info = columnInfo(col);
    return (
      <CellEditor
        value={rows[row]?.cells[col]}
        nullable={info?.nullable ?? true}
        allowDefault={row >= loadedRows}
        onCommit={(text) => commit(row, col, text)}
        onCancel={() => setEditing(null)}
      />
    );
  };

  const activate = (row: number, col: number) => {
    if (!editable || rows[row]?.state === 'deleted') return;
    if (BINARY.test(columnInfo(col)?.dataType ?? '')) {
      setStatus({ kind: 'info', text: 'Binary columns cannot be edited here.' });
      return;
    }
    setEditing({ row, col });
  };

  const toggleSort = (column: string) => {
    const current = page?.sort;
    const next = current?.column !== column ? { column, descending: false } : current.descending ? null : { column, descending: true };
    load(0, next);
  };

  const deleteSelected = () => {
    if (selected === null) return;
    if (selected >= loadedRows) {
      setEdits((e) => removeInsert(e, selected - loadedRows));
      setSelected(null);
    } else {
      setEdits((e) => toggleDelete(e, selected));
    }
  };

  const currentRowEdits = () => (page ? toRowEdits(edits, page.result.rows, columns, page.keyColumns) : []);

  if (!page) {
    return <div className="empty">{status ? <pre className="error-box">{status.text}</pre> : 'Loading…'}</div>;
  }

  const end = page.offset + loadedRows;
  const hasNext = page.total === null ? loadedRows === page.pageSize : end < page.total;

  return (
    <div className="layout">
      <div className="toolbar">
        <strong>{page.table.schema === 'main' ? page.table.name : `${page.table.schema}.${page.table.name}`}</strong>
        <button disabled={busy || page.offset === 0} onClick={() => load(Math.max(0, page.offset - page.pageSize))}>◀ Prev</button>
        <span className="muted">
          {loadedRows === 0 ? 'No rows' : `${page.offset + 1}–${end}`}
          {page.total !== null ? ` of ${page.total}` : ''}
        </span>
        <button disabled={busy || !hasNext} onClick={() => load(page.offset + page.pageSize)}>Next ▶</button>
        <button disabled={busy} onClick={() => load(page.offset)}>Reload</button>
        {editable && (
          <>
            <span className="divider" />
            <button onClick={() => setEdits((e) => addInsert(e))}>+ Row</button>
            <button disabled={selected === null} onClick={deleteSelected}>
              {selected !== null && edits.deletes.includes(selected) ? 'Undo Delete' : 'Delete Row'}
            </button>
          </>
        )}
        <span className="spacer" />
        {count > 0 && (
          <>
            <span className="badge">{count} unsaved</span>
            <button onClick={() => setEdits(EMPTY_EDITS)}>Discard</button>
            <button className="primary" onClick={() => post({ type: 'previewEdits', edits: currentRowEdits() })}>Review &amp; Save</button>
          </>
        )}
        <button onClick={() => post({ type: 'export', format: 'csv', resultIndex: 0 })}>Export CSV</button>
        <button onClick={() => post({ type: 'export', format: 'json', resultIndex: 0 })}>Export JSON</button>
      </div>
      {page.readOnlyReason && <div className="status muted">Read-only: {page.readOnlyReason}</div>}
      {editable && count === 0 && <div className="status muted">Double-click a cell to edit. Changes are saved only after you review them.</div>}
      {status && <div className={`status ${status.kind}`}>{status.text}</div>}
      <Grid
        columns={columns}
        rows={rows}
        rowNumberOffset={page.offset}
        sort={page.sort}
        onSort={toggleSort}
        selectedRow={selected}
        onSelectRow={setSelected}
        renderEditor={renderEditor}
        onCellActivate={activate}
      />
      {preview && (
        <PreviewDialog
          statements={preview.statements}
          error={preview.error}
          busy={busy}
          onCancel={() => setPreview(null)}
          onApply={() => {
            setBusy(true);
            post({ type: 'applyEdits', edits: currentRowEdits() });
          }}
        />
      )}
    </div>
  );
}
