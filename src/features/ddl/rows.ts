import type { DatabaseAdapter } from '../../adapters/types';
import type { CellValue } from '../../shared/types';

export type Row = Readonly<Record<string, CellValue>>;

/** Catalog lookups return few rows; the cap only guards against a runaway query. */
const MAX_CATALOG_ROWS = 10_000;

/** Runs a catalog query and returns rows keyed by column name. */
export async function catalogRows(adapter: DatabaseAdapter, sql: string, params: readonly CellValue[] = []): Promise<Row[]> {
  const result = await adapter.query(sql, params, { maxRows: MAX_CATALOG_ROWS });
  return result.rows.map((row) => Object.fromEntries(result.columns.map((column, i) => [column, row[i] ?? null])));
}

/** Value of a column by name, ignoring case (MySQL and SHOW statements vary in capitalisation). */
export function field(row: Row, name: string): CellValue {
  if (name in row) return row[name];
  const key = Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? null : row[key];
}

export function text(value: CellValue): string {
  return value === null ? '' : String(value);
}

export function textOrNull(value: CellValue): string | null {
  return value === null ? null : String(value);
}

export function flag(value: CellValue): boolean {
  return value === true || value === 1 || value === 't' || value === 'true' || value === '1' || value === 'YES';
}
