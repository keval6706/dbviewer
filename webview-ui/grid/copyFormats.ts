/** Text formats for copying a selected block of grid cells. Pure functions, no DOM. */
import { hasMainSchema } from '../../src/shared/dialects';
import type { CellValue, Dialect } from '../../src/shared/types';
import type { CellBlock } from './selection';

export type CopyFormat =
  | 'tsv'
  | 'tsv-headers'
  | 'csv'
  | 'csv-headers'
  | 'markdown'
  | 'json'
  | 'sql-insert'
  | 'sql-in'
  | 'column-names';

export interface CopyTable {
  readonly schema?: string;
  readonly name: string;
}

export interface CopyOptions {
  /** Identifier quoting and string escaping; ANSI double quotes when unknown. */
  readonly dialect?: Dialect;
  /** Table for INSERT statements; `table_name` is used when unknown. */
  readonly table?: CopyTable;
}

/** Copy As menu entries, in menu order. */
export const COPY_FORMATS: readonly { readonly format: CopyFormat; readonly label: string }[] = [
  { format: 'tsv', label: 'TSV (for Excel and Sheets)' },
  { format: 'tsv-headers', label: 'TSV with headers' },
  { format: 'csv', label: 'CSV' },
  { format: 'csv-headers', label: 'CSV with headers' },
  { format: 'markdown', label: 'Markdown table' },
  { format: 'json', label: 'JSON' },
  { format: 'sql-insert', label: 'SQL INSERT statements' },
  { format: 'sql-in', label: 'SQL IN list' },
  { format: 'column-names', label: 'Column names (quoted)' },
];

export const PLACEHOLDER_TABLE = 'table_name';

const plain = (value: CellValue, nullText: string): string => (value === null ? nullText : String(value));

function quoteDelimited(text: string, needsQuotes: RegExp): string {
  return needsQuotes.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Tab-separated, as Excel and Google Sheets paste it. Fields with tabs, line breaks or quotes are quoted. */
export function toTsv(block: CellBlock, headers: boolean, nullText = ''): string {
  const line = (values: readonly CellValue[]) =>
    values.map((v) => quoteDelimited(plain(v, nullText), /[\t\r\n"]/)).join('\t');
  const lines = block.rows.map(line);
  return (headers ? [line(block.columns), ...lines] : lines).join('\n');
}

/** RFC 4180 CSV: CRLF between records, fields with commas, quotes or line breaks are quoted. */
export function toCsv(block: CellBlock, headers: boolean, nullText = ''): string {
  const line = (values: readonly CellValue[]) =>
    values.map((v) => quoteDelimited(plain(v, nullText), /[,\r\n"]/)).join(',');
  const lines = block.rows.map(line);
  return (headers ? [line(block.columns), ...lines] : lines).join('\r\n');
}

const markdownCell = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');

/** GitHub-flavoured Markdown table; columns holding only numbers are right-aligned. */
export function toMarkdown(block: CellBlock): string {
  const numeric = block.columns.map((_, col) => {
    const values = block.rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined);
    return values.length > 0 && values.every((v) => typeof v === 'number');
  });
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [
    row(block.columns.map(markdownCell)),
    row(numeric.map((n) => (n ? '---:' : '---'))),
    ...block.rows.map((r) => row(r.map((v) => markdownCell(plain(v ?? null, 'NULL'))))),
  ].join('\n');
}

/** Unique keys for possibly repeated column names: id, id_2, id_3… */
function uniqueKeys(columns: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name}_${n}`;
  });
}

export function toJson(block: CellBlock): string {
  const keys = uniqueKeys(block.columns);
  const objects = block.rows.map((r) => Object.fromEntries(keys.map((key, i) => [key, r[i] ?? null])));
  return JSON.stringify(objects, null, 2);
}

export function quoteIdentifier(name: string, dialect: Dialect = 'postgres'): string {
  return dialect === 'mysql' ? `\`${name.replace(/`/g, '``')}\`` : `"${name.replace(/"/g, '""')}"`;
}

/** A SQL literal. Strings are always quoted, so numeric text (bigint, numeric) keeps its exact digits. */
export function sqlLiteral(value: CellValue, dialect: Dialect = 'postgres'): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const text = String(value);
  // MySQL treats backslash as an escape character in strings unless NO_BACKSLASH_ESCAPES is set.
  const escaped = dialect === 'mysql' ? text.replace(/\\/g, '\\\\') : text;
  return `'${escaped.replace(/'/g, "''")}'`;
}

function tableName(options: CopyOptions): string {
  const { table, dialect } = options;
  if (!table) return PLACEHOLDER_TABLE;
  const name = quoteIdentifier(table.name, dialect);
  const omitSchema = !table.schema || (dialect !== undefined && hasMainSchema(dialect) && table.schema === 'main');
  return omitSchema ? name : `${quoteIdentifier(table.schema ?? '', dialect)}.${name}`;
}

export function toInsert(block: CellBlock, options: CopyOptions): string {
  const target = tableName(options);
  const columns = block.columns.map((c) => quoteIdentifier(c, options.dialect)).join(', ');
  return block.rows
    .map((r) => `INSERT INTO ${target} (${columns}) VALUES (${r.map((v) => sqlLiteral(v, options.dialect)).join(', ')});`)
    .join('\n');
}

/** Distinct non-NULL values as `(a, b, c)`; empty when there are none. */
export function toInList(block: CellBlock, dialect: Dialect = 'postgres'): string {
  const literals = new Set<string>();
  for (const r of block.rows) {
    for (const v of r) {
      if (v !== null) literals.add(sqlLiteral(v, dialect));
    }
  }
  return literals.size === 0 ? '' : `(${[...literals].join(', ')})`;
}

export function toColumnNames(block: CellBlock, quoted: boolean, dialect: Dialect = 'postgres'): string {
  return block.columns.map((c) => (quoted ? quoteIdentifier(c, dialect) : c)).join(', ');
}

export function formatCopy(format: CopyFormat, block: CellBlock, options: CopyOptions): string {
  switch (format) {
    case 'tsv':
      return toTsv(block, false);
    case 'tsv-headers':
      return toTsv(block, true);
    case 'csv':
      return toCsv(block, false);
    case 'csv-headers':
      return toCsv(block, true);
    case 'markdown':
      return toMarkdown(block);
    case 'json':
      return toJson(block);
    case 'sql-insert':
      return toInsert(block, options);
    case 'sql-in':
      return toInList(block, options.dialect);
    case 'column-names':
      return toColumnNames(block, true, options.dialect);
  }
}
