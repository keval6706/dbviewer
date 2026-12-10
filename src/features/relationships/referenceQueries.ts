import type { ColumnFilter, ReferencingKey, TableQuery } from '../../shared/protocol';
import type { CellValue, Dialect, SqlStatement, TableRef } from '../../shared/types';
import { placeholder, qualifiedName, quoteIdent } from '../../sql/dialect';

const MAX_VALUE_LENGTH = 10_000;
/** Counting runs on user demand against possibly huge child tables; give up quickly. */
export const REFERENCE_COUNT_TIMEOUT_MS = 5_000;

/** Validates the row values the webview sent for a key's referenced columns. Throws for the user. */
export function validateKeyValues(key: ReferencingKey, raw: unknown): CellValue[] {
  if (!Array.isArray(raw) || raw.length !== key.refColumns.length) {
    throw new Error(`Expected ${key.refColumns.length} key value(s) for ${key.name}.`);
  }
  return raw.map((value: unknown): CellValue => {
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.length <= MAX_VALUE_LENGTH) return value;
    throw new Error('Key values must be short text, numbers, booleans or NULL.');
  });
}

export function childTable(key: ReferencingKey): TableRef {
  return { schema: key.schema, name: key.table };
}

/**
 * COUNT of child rows referencing one parent row. Returns null when a key value is NULL:
 * a NULL never matches a foreign key, so there is nothing to count.
 */
export function buildReferenceCount(dialect: Dialect, key: ReferencingKey, values: readonly CellValue[]): SqlStatement | null {
  if (values.some((v) => v === null)) return null;
  const conditions = key.columns.map((column, i) => `${quoteIdent(dialect, column)} = ${placeholder(dialect, i + 1)}`);
  return {
    sql: `SELECT COUNT(*) FROM ${qualifiedName(dialect, childTable(key))} WHERE ${conditions.join(' AND ')}`,
    params: [...values],
  };
}

/** Table query that shows the child rows referencing one parent row (eq filters on the FK columns). */
export function referencingRowsQuery(key: ReferencingKey, values: readonly CellValue[]): TableQuery {
  const filters = key.columns.map((column, i): ColumnFilter => {
    const value = values[i];
    return value === null || value === undefined
      ? { column, op: 'isNull', value: '' }
      : { column, op: 'eq', value: String(value) };
  });
  return { filters, search: '', where: '' };
}
