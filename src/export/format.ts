import type { CellValue, QueryResult } from '../shared/types';

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function csvField(value: CellValue): string {
  if (value === null) {
    return '';
  }
  const text = String(value);
  // Prefix text that spreadsheets would run as a formula (CSV injection). Numbers sent as strings,
  // such as Postgres bigint/numeric, are left alone so "-5.2" stays a number.
  const isFormula = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text);
  const safe = isFormula ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180 CSV with a header row and CRLF line endings. NULL becomes an empty field. */
export function toCsv(result: Pick<QueryResult, 'columns' | 'rows'>): string {
  const lines = [result.columns.map(csvField), ...result.rows.map((row) => row.map(csvField))];
  return lines.map((cells) => cells.join(',')).join('\r\n') + '\r\n';
}

/** A JSON array of objects keyed by column name. Duplicate column names get a numeric suffix. */
export function toJson(result: Pick<QueryResult, 'columns' | 'rows'>): string {
  const seen = new Map<string, number>();
  const keys = result.columns.map((name) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
  const objects = result.rows.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? null])));
  return JSON.stringify(objects, null, 2) + '\n';
}
