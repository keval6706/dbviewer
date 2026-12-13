/**
 * Pure helpers for the row inspector and transposed view. The webview cannot import src/sql,
 * so identifier and literal quoting mirror src/sql/dialect.ts here.
 */
import { hasMainSchema } from '../../../src/shared/dialects';
import type { CellValue, ColumnInfo, Dialect, TableRef } from '../../../src/shared/types';

/** JSON columns, and DuckDB's nested types, whose values arrive as JSON text. */
const JSON_TYPE = /json|^(?:STRUCT|MAP|UNION|TUPLE)\b/i;

export function quoteIdentifier(dialect: Dialect, name: string): string {
  return dialect === 'mysql' ? '`' + name.replaceAll('`', '``') + '`' : '"' + name.replaceAll('"', '""') + '"';
}

export function qualifiedTable(dialect: Dialect, table: TableRef): string {
  if (hasMainSchema(dialect) && table.schema === 'main') return quoteIdentifier(dialect, table.name);
  return `${quoteIdentifier(dialect, table.schema)}.${quoteIdentifier(dialect, table.name)}`;
}

/** A SQL literal for a cell value. MySQL treats backslash as an escape in strings by default. */
export function sqlLiteral(dialect: Dialect, value: CellValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') {
    if (dialect === 'sqlite') return value ? '1' : '0';
    return value ? 'TRUE' : 'FALSE';
  }
  const escaped = dialect === 'mysql' ? value.replaceAll('\\', '\\\\') : value;
  return `'${escaped.replaceAll("'", "''")}'`;
}

/** INSERT statement for one row; columns past the end of the row are left out. */
export function buildInsert(dialect: Dialect, table: TableRef, columns: readonly string[], row: readonly CellValue[]): string {
  const present = columns.flatMap((name, i) => (i < row.length ? [{ name, value: row[i] }] : []));
  if (present.length === 0) throw new Error('The row has no values to insert.');
  const names = present.map((p) => quoteIdentifier(dialect, p.name)).join(', ');
  const values = present.map((p) => sqlLiteral(dialect, p.value)).join(', ');
  return `INSERT INTO ${qualifiedTable(dialect, table)} (${names}) VALUES (${values});`;
}

function jsonValue(value: CellValue, info: ColumnInfo | undefined): unknown {
  if (typeof value !== 'string' || !info || !JSON_TYPE.test(info.dataType)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** The row as pretty JSON; JSON columns are nested as objects instead of strings. */
export function rowToJson(columns: readonly string[], row: readonly CellValue[], columnInfo?: readonly ColumnInfo[]): string {
  const entries = columns.map((name, i) => [name, jsonValue(row[i] ?? null, columnInfo?.find((c) => c.name === name))]);
  return JSON.stringify(Object.fromEntries(entries), null, 2);
}

function looksLikeJson(value: string): boolean {
  const text = value.trimStart();
  if (text[0] !== '{' && text[0] !== '[') return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/** The column's declared type, or a type inferred from the value when unknown. */
export function fieldType(value: CellValue, info?: ColumnInfo): string {
  if (info?.dataType) return info.dataType;
  if (value === null) return 'null';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return looksLikeJson(value) ? 'json' : 'text';
}

function displayText(value: CellValue | undefined): string {
  return value === null || value === undefined ? 'NULL' : String(value);
}

/** Indexes of fields whose name or value contains the search text (case-insensitive). */
export function matchingFields(columns: readonly string[], row: readonly CellValue[], search: string): number[] {
  const needle = search.trim().toLowerCase();
  return columns.flatMap((name, i) =>
    !needle || name.toLowerCase().includes(needle) || displayText(row[i]).toLowerCase().includes(needle) ? [i] : [],
  );
}

/** Rows become columns: each output row is [field name, value in row 1, value in row 2, ...]. */
export function transposePage(columns: readonly string[], rows: readonly (readonly CellValue[])[]): CellValue[][] {
  return columns.map((name, i) => [name, ...rows.map((r) => r[i] ?? null)]);
}
