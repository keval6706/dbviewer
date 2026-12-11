/**
 * Grid context-menu entries and shortcuts of the table editor: filter by the selected value, and
 * row actions (duplicate, set NULL / DEFAULT, fill down, delete) that become ordinary pending edits.
 */
import { IconArrowBackUp, IconArrowBarToDown, IconCopy, IconFilter, IconTrash } from '@tabler/icons-react';
import type { KeyboardEvent } from 'react';
import type { ColumnFilter, TablePage, TableQuery } from '../../../src/shared/protocol';
import type { CellValue } from '../../../src/shared/types';
import type { PendingEdits } from '../../editState';
import type { GridMenuContext, GridMenuItem } from '../../grid/GridContextMenu';
import type { GridRow } from '../../grid/GridRowView';
import { selectedColumns, type CellRange } from '../../grid/selection';
import { appendFilter, cellFilterOptions } from './cellFilter';
import { shortcutLabel, tableActionKey } from './keys';
import { deleteRows, duplicateRows, fillDown, setCells, skipMessage, type BulkResult, type CellAssignment, type EditContext } from './rowActions';

export interface TableActionsOptions {
  /** Null until the first page has loaded; there are no actions then. */
  readonly page: TablePage | null;
  readonly columns: readonly string[];
  /** Rows as shown: loaded rows with pending edits applied, then the new rows. */
  readonly rows: readonly GridRow[];
  readonly edits: PendingEdits;
  readonly setEdits: (edits: PendingEdits) => void;
  /** False for read-only connections and tables without a primary key. */
  readonly editable: boolean;
  /** Shows the table with another query, like pressing Apply in the filter bar. */
  readonly onQuery: (query: TableQuery) => void;
  readonly onRowsDropped: () => void;
  readonly notify: (kind: 'info' | 'error', message: string) => void;
}

export interface TableActions {
  readonly menuItems: (context: GridMenuContext) => GridMenuItem[];
  /** Handles the row-action shortcuts for the grid's selection; calls preventDefault() on the keys it uses. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>, range: CellRange | null) => void;
}

const rowsOf = (range: CellRange): number[] => Array.from({ length: range.bottom - range.top + 1 }, (_, i) => range.top + i);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const NO_ACTIONS: TableActions = { menuItems: () => [], onKeyDown: () => undefined };

/** Not a stateful hook: it builds the handlers for the current render, so it can be called before an early return. */
export function useTableActions(options: TableActionsOptions): TableActions {
  const { page } = options;
  return page ? tableActions(page, options) : NO_ACTIONS;
}

function tableActions(page: TablePage, options: TableActionsOptions): TableActions {
  const { columns, rows, edits, editable } = options;
  const loaded = page.result.rows.length;
  const ctx: EditContext = {
    columns,
    info: columns.map((name) => page.columns.find((c) => c.name === name)),
    original: page.result.rows,
    rows,
    dialect: page.dialect,
  };

  const report = (result: BulkResult, action: string) => {
    options.setEdits(result.edits);
    const skipped = skipMessage(result.skipped);
    if (result.changed === 0 && !skipped) options.notify('info', `${action}: nothing to change.`);
    else if (skipped) options.notify('info', `${action}: changed ${plural(result.changed, 'cell')}. ${skipped}`);
  };

  const actions = {
    duplicate: (r: CellRange) => {
      const result = duplicateRows(edits, ctx, rowsOf(r));
      options.setEdits(result.edits);
    },
    setNull: (r: CellRange) => report(setCells(edits, ctx, r, { kind: 'value', value: null }), 'Set NULL'),
    setDefault: (r: CellRange) => report(setCells(edits, ctx, r, { kind: 'default' } satisfies CellAssignment), 'Set DEFAULT'),
    fillDown: (r: CellRange) => report(fillDown(edits, ctx, r), 'Fill down'),
    deleteRows: (r: CellRange) => {
      const next = deleteRows(edits, rowsOf(r), loaded);
      options.setEdits(next);
      if (next.inserts.length !== edits.inserts.length) options.onRowsDropped();
    },
  };

  const filter = (condition: ColumnFilter) => {
    const result = appendFilter(page.query, condition);
    if ('error' in result) options.notify('info', result.error);
    else options.onQuery(result.query);
  };

  const filterItems = (context: GridMenuContext): GridMenuItem[] => {
    const r = context.range;
    const cols = selectedColumns(r);
    if (cols.length !== 1) return [];
    const col = cols[0];
    // Only rows loaded from the database: new rows are not there to match yet.
    const values: CellValue[] = rowsOf(r).filter((i) => i < loaded).map((i) => page.result.rows[i]?.[col] ?? null);
    if (values.length === 0) return [];
    const column = columns[col] ?? '';
    return cellFilterOptions(column, ctx.info[col], values).map((o, i) => ({
      key: o.key,
      label: o.label,
      icon: i === 0 ? <IconFilter size={14} /> : undefined,
      onClick: () => filter(o.filter),
    }));
  };

  const editItems = (context: GridMenuContext): GridMenuItem[] => {
    if (!editable) return [];
    const r = context.range;
    const rowCount = r.bottom - r.top + 1;
    const existing = rowsOf(r).filter((i) => i < loaded);
    const allDeleted = existing.length > 0 && existing.every((i) => edits.deletes.includes(i));
    const rowWord = rowCount === 1 ? 'row' : `${rowCount} rows`;
    return [
      { key: 'duplicate', label: `Duplicate ${rowWord}`, icon: <IconCopy size={14} />, shortcut: shortcutLabel('duplicate'), onClick: () => actions.duplicate(r), dividerBefore: true },
      { key: 'set-null', label: 'Set NULL', shortcut: shortcutLabel('setNull'), onClick: () => actions.setNull(r) },
      { key: 'set-default', label: 'Set DEFAULT', onClick: () => actions.setDefault(r) },
      { key: 'fill-down', label: 'Fill down', icon: <IconArrowBarToDown size={14} />, disabled: rowCount < 2, onClick: () => actions.fillDown(r) },
      {
        key: 'delete-rows',
        label: allDeleted ? `Undo delete ${rowWord}` : `Delete ${rowWord}`,
        icon: allDeleted ? <IconArrowBackUp size={14} /> : <IconTrash size={14} />,
        color: allDeleted ? undefined : 'red',
        shortcut: shortcutLabel('deleteRows'),
        onClick: () => actions.deleteRows(r),
      },
    ];
  };

  const menuItems = (context: GridMenuContext): GridMenuItem[] => [...filterItems(context), ...editItems(context)];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, range: CellRange | null) => {
    if (!editable || !range || event.target !== event.currentTarget) return;
    const action = tableActionKey(event);
    if (!action) return;
    event.preventDefault();
    // Keep VS Code from also handling the key (the webview forwards unhandled keys to the workbench).
    event.stopPropagation();
    actions[action](range);
  };

  return { menuItems, onKeyDown };
}
