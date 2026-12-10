import type { CellValue, RowEdit } from '../src/shared/types';

/** Unsaved changes to the current page. Every update returns a new object. */
export interface PendingEdits {
  /** Changed cells by row index into the loaded page. */
  readonly updates: Readonly<Record<number, Readonly<Record<string, CellValue>>>>;
  readonly deletes: readonly number[];
  readonly inserts: readonly Readonly<Record<string, CellValue>>[];
}

export const EMPTY_EDITS: PendingEdits = { updates: {}, deletes: [], inserts: [] };

export function pendingCount(edits: PendingEdits): number {
  const updatedRows = Object.keys(edits.updates).filter((row) => !edits.deletes.includes(Number(row))).length;
  return updatedRows + edits.deletes.length + edits.inserts.length;
}

/** Sets a cell on an existing row; setting it back to the original value clears the change. */
export function setCell(
  edits: PendingEdits,
  rowIndex: number,
  column: string,
  value: CellValue,
  original: CellValue,
): PendingEdits {
  const row = { ...(edits.updates[rowIndex] ?? {}) };
  if (value === original) {
    delete row[column];
  } else {
    row[column] = value;
  }
  const updates = { ...edits.updates };
  if (Object.keys(row).length === 0) {
    delete updates[rowIndex];
  } else {
    updates[rowIndex] = row;
  }
  return { ...edits, updates };
}

export function toggleDelete(edits: PendingEdits, rowIndex: number): PendingEdits {
  const deletes = edits.deletes.includes(rowIndex)
    ? edits.deletes.filter((r) => r !== rowIndex)
    : [...edits.deletes, rowIndex];
  return { ...edits, deletes };
}

export function addInsert(edits: PendingEdits): PendingEdits {
  return { ...edits, inserts: [...edits.inserts, {}] };
}

export function setInsertCell(edits: PendingEdits, insertIndex: number, column: string, value: CellValue | undefined): PendingEdits {
  const inserts = edits.inserts.map((row, i) => {
    if (i !== insertIndex) {
      return row;
    }
    const next = { ...row };
    if (value === undefined) {
      delete next[column];
    } else {
      next[column] = value;
    }
    return next;
  });
  return { ...edits, inserts };
}

export function removeInsert(edits: PendingEdits, insertIndex: number): PendingEdits {
  return { ...edits, inserts: edits.inserts.filter((_, i) => i !== insertIndex) };
}

function rowKey(row: readonly CellValue[], columns: readonly string[], keyColumns: readonly string[]): Record<string, CellValue> {
  return Object.fromEntries(keyColumns.map((k) => [k, row[columns.indexOf(k)] ?? null]));
}

/** Turns pending changes into the edit list the host validates and converts to SQL. Deletes win over updates. */
export function toRowEdits(
  edits: PendingEdits,
  rows: readonly (readonly CellValue[])[],
  columns: readonly string[],
  keyColumns: readonly string[],
): RowEdit[] {
  const deletes: RowEdit[] = edits.deletes
    .filter((i) => rows[i])
    .map((i) => ({ kind: 'delete', key: rowKey(rows[i], columns, keyColumns) }));
  const updates: RowEdit[] = Object.entries(edits.updates)
    .map(([index, changes]) => [Number(index), changes] as const)
    .filter(([index]) => rows[index] && !edits.deletes.includes(index))
    .map(([index, changes]) => ({
      kind: 'update',
      key: rowKey(rows[index], columns, keyColumns),
      changes,
      expected: Object.fromEntries(Object.keys(changes).map((c) => [c, rows[index][columns.indexOf(c)] ?? null])),
    }));
  const inserts: RowEdit[] = edits.inserts.map((values) => ({ kind: 'insert', values }));
  return [...deletes, ...updates, ...inserts];
}

export interface ColumnHint {
  readonly dataType: string;
  readonly nullable: boolean;
}

type ValueKind = 'number' | 'boolean' | 'text' | 'other';

const NUMBER_TYPE = /int|serial|numeric|decimal|real|double|float|money|number/i;
const BOOLEAN_TYPE = /^bool|^tinyint\(1\)/i;
const TEXT_TYPE = /char|text|clob|string|uuid|enum|^set/i;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function kindOf(hint: ColumnHint | undefined, original: CellValue | undefined): ValueKind {
  if (hint) {
    if (BOOLEAN_TYPE.test(hint.dataType)) return 'boolean';
    if (NUMBER_TYPE.test(hint.dataType)) return 'number';
    if (TEXT_TYPE.test(hint.dataType) || hint.dataType === '') return 'text';
    return 'other';
  }
  if (typeof original === 'number') return 'number';
  if (typeof original === 'boolean') return 'boolean';
  return 'text';
}

/**
 * Converts typed text to a cell value using the column's type.
 * Empty input in a nullable non-text column becomes NULL, since "" is not a valid number, date or boolean.
 * Numbers too large to be exact in JavaScript are sent as text and cast by the database.
 */
export function parseInput(text: string, original: CellValue | undefined, hint?: ColumnHint): CellValue {
  const kind = kindOf(hint, original);
  const trimmed = text.trim();
  if (kind !== 'text' && trimmed === '' && (hint?.nullable ?? true)) {
    return null;
  }
  if (kind === 'number' && PLAIN_NUMBER.test(trimmed)) {
    const n = Number(trimmed);
    // JavaScript numbers hold about 15 significant digits; longer values go as text so nothing is rounded.
    const digits = trimmed.replace(/[eE].*$/, '').replace(/[^0-9]/g, '').replace(/^0+/, '').length;
    const exact = Number.isFinite(n) && digits <= 15;
    return exact ? n : trimmed;
  }
  if (kind === 'boolean') {
    const lowered = trimmed.toLowerCase();
    if (['true', 't', '1', 'yes'].includes(lowered)) return true;
    if (['false', 'f', '0', 'no'].includes(lowered)) return false;
  }
  return text;
}
