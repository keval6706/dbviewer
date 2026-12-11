import type { CellValue, RowEdit } from '../shared/types';

export const MAX_EDITS_PER_APPLY = 5000;

function isCellValue(value: unknown): value is CellValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function cellRecord(raw: unknown, allowed: ReadonlySet<string>, label: string): Record<string, CellValue> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${label} must be an object`);
  }
  const out: Record<string, CellValue> = {};
  for (const [column, value] of Object.entries(raw)) {
    if (!allowed.has(column)) {
      throw new Error(`Unknown column "${column}" in ${label}`);
    }
    if (!isCellValue(value)) {
      throw new Error(`Unsupported value for column "${column}"`);
    }
    out[column] = value;
  }
  return out;
}

/** Columns an update sets to DEFAULT: known, listed once, and not also given a value. */
function defaultColumns(raw: unknown, allowed: ReadonlySet<string>, changes: Readonly<Record<string, CellValue>>): string[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw) || raw.some((c) => typeof c !== 'string')) {
    throw new Error('DEFAULT columns must be a list of column names');
  }
  const columns = raw as string[];
  for (const column of columns) {
    if (!allowed.has(column)) {
      throw new Error(`Unknown column "${column}" in DEFAULT columns`);
    }
    if (column in changes) {
      throw new Error(`Column "${column}" is given both a value and DEFAULT`);
    }
  }
  if (new Set(columns).size !== columns.length) {
    throw new Error('A column is set to DEFAULT more than once');
  }
  return columns;
}

function keyRecord(raw: unknown, keyColumns: readonly string[]): Record<string, CellValue> {
  const key = cellRecord(raw, new Set(keyColumns), 'row key');
  const provided = Object.keys(key).sort();
  const expected = [...keyColumns].sort();
  if (provided.length !== expected.length || provided.some((c, i) => c !== expected[i])) {
    throw new Error(`Row key must contain exactly the primary key columns: ${keyColumns.join(', ')}`);
  }
  return key;
}

/**
 * Checks edits received from the webview against the table's real columns and primary key.
 * Throws on anything unexpected, so malformed input never reaches SQL generation.
 */
export function validateEdits(
  raw: unknown,
  columns: readonly string[],
  keyColumns: readonly string[],
): RowEdit[] {
  if (!Array.isArray(raw)) {
    throw new Error('Edits must be a list');
  }
  if (raw.length > MAX_EDITS_PER_APPLY) {
    throw new Error(`Too many edits at once (${raw.length}); apply at most ${MAX_EDITS_PER_APPLY}`);
  }
  if (keyColumns.length === 0) {
    throw new Error('This table has no primary key, so rows cannot be edited safely');
  }
  const allowed = new Set(columns);
  return raw.map((entry: unknown): RowEdit => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('Each edit must be an object');
    }
    const edit = entry as Record<string, unknown>;
    switch (edit.kind) {
      case 'update': {
        const changes = cellRecord(edit.changes, allowed, 'changes');
        const defaults = defaultColumns(edit.defaults, allowed, changes);
        if (Object.keys(changes).length === 0 && defaults.length === 0) {
          throw new Error('An update has no changed cells');
        }
        const key = keyRecord(edit.key, keyColumns);
        const withDefaults = defaults.length ? { defaults } : {};
        if (edit.expected === undefined) {
          return { kind: 'update', key, changes, ...withDefaults };
        }
        const expected = cellRecord(edit.expected, new Set([...Object.keys(changes), ...defaults]), 'expected values');
        return { kind: 'update', key, changes, ...withDefaults, expected };
      }
      case 'insert':
        return { kind: 'insert', values: cellRecord(edit.values, allowed, 'new row') };
      case 'delete':
        return { kind: 'delete', key: keyRecord(edit.key, keyColumns) };
      default:
        throw new Error('Unknown edit type');
    }
  });
}
