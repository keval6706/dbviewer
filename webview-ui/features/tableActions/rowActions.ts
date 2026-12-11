/**
 * Bulk edits for the table editor's grid: duplicate rows, set cells to NULL or DEFAULT, and fill down.
 * Pure functions over PendingEdits, so every result is an ordinary unsaved change that can be
 * reviewed, saved or discarded like a typed edit.
 */
import type { CellValue, ColumnInfo, Dialect } from '../../../src/shared/types';
import { editorKind } from '../../columnKinds';
import { addInsert, setCell, setCellDefault, setInsertCell, type PendingEdits } from '../../editState';
import { selectedColumns, type CellRange } from '../../grid/selection';

/** A row as the grid shows it (structurally a GridRow; kept here so this module has no JSX imports). */
export interface ShownRow {
  readonly cells: readonly CellValue[];
  readonly state?: 'deleted' | 'inserted';
  /** Columns shown as DEFAULT. */
  readonly defaults?: ReadonlySet<number>;
}

export interface EditContext {
  /** Grid column names, by column index. */
  readonly columns: readonly string[];
  /** Column metadata by column index; undefined when the table does not report the column. */
  readonly info: readonly (ColumnInfo | undefined)[];
  /** Rows as loaded from the database. */
  readonly original: readonly (readonly CellValue[])[];
  /** Rows as shown: loaded rows with pending edits applied, then the new rows. */
  readonly rows: readonly ShownRow[];
  readonly dialect: Dialect;
}

export type CellAssignment = { readonly kind: 'value'; readonly value: CellValue } | { readonly kind: 'default' };

export type SkipReason = 'generated' | 'notNullable' | 'noDefault' | 'sqliteDefault' | 'binary' | 'unknown' | 'primaryKey';

export interface Skip {
  readonly column: string;
  readonly reason: SkipReason;
}

export interface BulkResult {
  readonly edits: PendingEdits;
  /** Cells whose pending value changed. */
  readonly changed: number;
  /** Columns that were left alone, once per column and reason. */
  readonly skipped: readonly Skip[];
}

const AUTO_DEFAULT = /nextval\(|identity|auto_increment|\bgenerated\b/i;

/** Filled in by the database: keys, sequences, identity, auto_increment and generated columns. */
export function isAutoColumn(info: ColumnInfo): boolean {
  return info.isPrimaryKey || Boolean(info.generated) || AUTO_DEFAULT.test(info.defaultValue ?? '');
}

const isBinary = (info: ColumnInfo): boolean => editorKind(info) === 'binary';

/** Why a cell cannot take the assignment, or null when it can. */
function refusal(ctx: EditContext, row: number, info: ColumnInfo | undefined, assignment: CellAssignment): SkipReason | null {
  if (!info) return 'unknown';
  if (info.generated) return 'generated';
  const existing = row < ctx.original.length;
  if (existing && info.isPrimaryKey) return 'primaryKey';
  if (assignment.kind === 'value') {
    return assignment.value === null && !info.nullable ? 'notNullable' : null;
  }
  if (!existing) return null;
  if (info.defaultValue === null) return 'noDefault';
  return ctx.dialect === 'sqlite' ? 'sqliteDefault' : null;
}

/** Applies one assignment; returns whether the pending state of the cell changed. */
function assign(edits: PendingEdits, ctx: EditContext, row: number, col: number, assignment: CellAssignment): { edits: PendingEdits; changed: boolean } {
  const name = ctx.columns[col];
  const shown = ctx.rows[row];
  const loaded = ctx.original.length;
  if (row >= loaded) {
    const value = assignment.kind === 'default' ? undefined : assignment.value;
    const wasDefault = shown?.defaults?.has(col) ?? false;
    const changed = value === undefined ? !wasDefault : wasDefault || shown?.cells[col] !== value;
    return { edits: setInsertCell(edits, row - loaded, name, value), changed };
  }
  const original = ctx.original[row][col] ?? null;
  if (assignment.kind === 'default') {
    return { edits: setCellDefault(edits, row, name), changed: !(shown?.defaults?.has(col) ?? false) };
  }
  const changed = shown?.defaults?.has(col) || shown?.cells[col] !== assignment.value;
  return { edits: setCell(edits, row, name, assignment.value, original), changed: Boolean(changed) };
}

interface Accumulator {
  readonly edits: PendingEdits;
  readonly changed: number;
  readonly skipped: readonly Skip[];
}

function addSkip(skipped: readonly Skip[], skip: Skip): readonly Skip[] {
  return skipped.some((s) => s.column === skip.column && s.reason === skip.reason) ? skipped : [...skipped, skip];
}

/** Applies assignments to cells, skipping deleted rows and cells the column does not allow. */
function applyAll(
  edits: PendingEdits,
  ctx: EditContext,
  targets: readonly { readonly row: number; readonly col: number; readonly assignment: CellAssignment }[],
  extraCheck: (info: ColumnInfo) => SkipReason | null = () => null,
): BulkResult {
  return targets.reduce<Accumulator>(
    (acc, { row, col, assignment }) => {
      if (ctx.rows[row]?.state === 'deleted' || !ctx.rows[row]) return acc;
      const info = ctx.info[col];
      const reason = refusal(ctx, row, info, assignment) ?? (info ? extraCheck(info) : null);
      if (reason) return { ...acc, skipped: addSkip(acc.skipped, { column: ctx.columns[col] ?? '', reason }) };
      const result = assign(acc.edits, ctx, row, col, assignment);
      return { edits: result.edits, changed: acc.changed + (result.changed ? 1 : 0), skipped: acc.skipped };
    },
    { edits, changed: 0, skipped: [] },
  );
}

/** Selected cells from `fromRow` down; only the columns shown (a range can skip hidden columns). */
function cellsOf(range: CellRange, fromRow = range.top) {
  const cells: { row: number; col: number }[] = [];
  const cols = selectedColumns(range);
  for (let row = fromRow; row <= range.bottom; row++) {
    for (const col of cols) cells.push({ row, col });
  }
  return cells;
}

/** Sets every selected cell to NULL or DEFAULT. */
export function setCells(edits: PendingEdits, ctx: EditContext, range: CellRange, assignment: CellAssignment): BulkResult {
  return applyAll(edits, ctx, cellsOf(range).map((cell) => ({ ...cell, assignment })));
}

/** Copies the top cell of each selected column into the selected cells below it. */
export function fillDown(edits: PendingEdits, ctx: EditContext, range: CellRange): BulkResult {
  const source = ctx.rows[range.top];
  const targets = cellsOf(range, range.top + 1).map((cell) => {
    const isDefault = source?.defaults?.has(cell.col) ?? false;
    const assignment: CellAssignment = isDefault ? { kind: 'default' } : { kind: 'value', value: source?.cells[cell.col] ?? null };
    return { ...cell, assignment };
  });
  // Binary values are shown as text, which would not round-trip.
  return applyAll(edits, ctx, targets, (info) => (isBinary(info) ? 'binary' : null));
}

/**
 * Adds a new row for each given row (in row order), copying its values. Columns the database fills in (keys,
 * identity, generated), binary columns and cells already set to DEFAULT are left to DEFAULT.
 */
export function duplicateRows(edits: PendingEdits, ctx: EditContext, rowIndexes: readonly number[]): { edits: PendingEdits; added: number } {
  const sources = [...rowIndexes].sort((a, b) => a - b).map((i) => ctx.rows[i]).filter((row): row is ShownRow => row !== undefined);
  const next = sources.reduce((acc, row) => {
    const values = Object.fromEntries(
      ctx.columns.flatMap((name, col) => {
        const info = ctx.info[col];
        if (!info || isAutoColumn(info) || isBinary(info) || row.defaults?.has(col)) return [];
        return [[name, row.cells[col] ?? null] as const];
      }),
    );
    const added = addInsert(acc);
    const index = added.inserts.length - 1;
    return Object.entries(values).reduce((e, [name, value]) => setInsertCell(e, index, name, value), added);
  }, edits);
  return { edits: next, added: sources.length };
}

const REASON_TEXT: Readonly<Record<SkipReason, string>> = {
  generated: 'computed by the database',
  notNullable: 'cannot be NULL',
  noDefault: 'has no default',
  sqliteDefault: 'SQLite cannot set existing rows to DEFAULT',
  binary: 'binary columns cannot be edited here',
  unknown: 'not a column of this table',
  primaryKey: 'part of the primary key',
};

/** "Skipped a (cannot be NULL) and b (has no default)." or an empty string. */
export function skipMessage(skipped: readonly Skip[]): string {
  if (skipped.length === 0) return '';
  const parts = skipped.map((s) => `${s.column} (${REASON_TEXT[s.reason]})`);
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Skipped ${list}.`;
}

/**
 * Deletes the given rows: existing rows are marked for deletion (or unmarked, when all of them already
 * are) and new rows are dropped. `loaded` is the number of rows loaded from the database.
 */
export function deleteRows(edits: PendingEdits, rowIndexes: readonly number[], loaded: number): PendingEdits {
  const existing = [...new Set(rowIndexes.filter((i) => i < loaded))];
  const allDeleted = existing.length > 0 && existing.every((i) => edits.deletes.includes(i));
  const deletes = allDeleted
    ? edits.deletes.filter((i) => !existing.includes(i))
    : [...edits.deletes, ...existing.filter((i) => !edits.deletes.includes(i))];
  const dropped = new Set(rowIndexes.filter((i) => i >= loaded).map((i) => i - loaded));
  return { ...edits, deletes, inserts: edits.inserts.filter((_, i) => !dropped.has(i)) };
}
