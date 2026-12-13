/**
 * Multi-row parameterized INSERT statements. Pure, so it is unit-tested without a database.
 */
import { placeholder, qualifiedName, quoteIdent } from '../../sql/dialect';
import type { CellValue, Dialect, SqlStatement, TableRef } from '../../shared/types';

/**
 * Bound parameters allowed in one statement. PostgreSQL and MySQL allow 65535;
 * SQLite builds may be compiled with as few as 999, so stay under that.
 */
const MAX_PARAMS: Record<Dialect, number> = { postgres: 65535, mysql: 65535, sqlite: 999, duckdb: 65535 };

/** Rows that fit in one INSERT, given the number of columns and the batch size. */
export function rowsPerStatement(dialect: Dialect, columnCount: number, batchSize: number): number {
  const byParams = Math.floor(MAX_PARAMS[dialect] / Math.max(1, columnCount));
  return Math.max(1, Math.min(batchSize, byParams));
}

/** One INSERT for the rows: `INSERT INTO t (a, b) VALUES ($1, $2), ($3, $4)`. */
export function buildInsert(dialect: Dialect, table: TableRef, columns: readonly string[], rows: readonly (readonly CellValue[])[]): SqlStatement {
  if (columns.length === 0) throw new Error('No columns to insert.');
  if (rows.length === 0) throw new Error('No rows to insert.');
  let n = 0;
  const tuples = rows.map((row) => {
    if (row.length !== columns.length) throw new Error('Row width does not match the column list.');
    return `(${row.map(() => placeholder(dialect, ++n)).join(', ')})`;
  });
  const names = columns.map((c) => quoteIdent(dialect, c)).join(', ');
  return {
    sql: `INSERT INTO ${qualifiedName(dialect, table)} (${names}) VALUES ${tuples.join(', ')}`,
    params: rows.flat(),
  };
}

/** INSERT statements for one batch, split so each stays under the parameter limit. */
export function buildBatch(dialect: Dialect, table: TableRef, columns: readonly string[], rows: readonly (readonly CellValue[])[]): SqlStatement[] {
  const size = rowsPerStatement(dialect, columns.length, rows.length);
  const statements: SqlStatement[] = [];
  for (let start = 0; start < rows.length; start += size) {
    statements.push(buildInsert(dialect, table, columns, rows.slice(start, start + size)));
  }
  return statements;
}

/**
 * Removes every row before a "replace" import. PostgreSQL TRUNCATE is transactional;
 * MySQL's TRUNCATE commits implicitly, so MySQL and SQLite use DELETE to stay in the transaction.
 */
export function buildDeleteAll(dialect: Dialect, table: TableRef): string {
  const name = qualifiedName(dialect, table);
  return dialect === 'postgres' ? `TRUNCATE TABLE ${name}` : `DELETE FROM ${name}`;
}

/** Splits [0, total) into consecutive ranges of at most `size`. */
export function batchRanges(total: number, size: number): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (let start = 0; start < total; start += size) {
    ranges.push({ start, end: Math.min(total, start + size) });
  }
  return ranges;
}
