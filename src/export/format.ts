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

/** Plain decimal text with no leading zeros (so "00123" stays text) and at most 15 significant digits. */
const SAFE_NUMBER_TEXT = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const MAX_SIGNIFICANT_DIGITS = 15;

/**
 * The value written to a spreadsheet cell. Numbers stay numbers; text that is a plain number which a
 * double holds exactly (e.g. Postgres bigint/numeric sent as text) becomes a number; everything else,
 * including dates and text starting with = + - @, stays a string, so it is never run as a formula.
 * NULL becomes an empty cell.
 */
export function xlsxCellValue(value: CellValue): string | number | boolean | null {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (!SAFE_NUMBER_TEXT.test(value)) {
    return value;
  }
  const digits = value.replace(/^-/, '').replace('.', '').replace(/^0+/, '');
  if (digits.length > MAX_SIGNIFICANT_DIGITS) {
    return value;
  }
  const number = Number(value);
  return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value;
}

const MIN_WIDTH = 8;
const MAX_WIDTH = 60;
const WIDTH_SAMPLE_ROWS = 500;

/** Column widths (in characters) from the header and the first rows. */
export function xlsxColumnWidths(result: Pick<QueryResult, 'columns' | 'rows'>): number[] {
  const sample = result.rows.slice(0, WIDTH_SAMPLE_ROWS);
  return result.columns.map((name, i) => {
    const longest = sample.reduce((max, row) => Math.max(max, row[i] === null || row[i] === undefined ? 0 : String(row[i]).length), name.length);
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2));
  });
}

/** An .xlsx workbook with one sheet: a bold, frozen header row and one row per result row. */
export async function toXlsx(result: Pick<QueryResult, 'columns' | 'rows'>, sheetName = 'Result'): Promise<Uint8Array> {
  // Loaded on demand: exceljs is large and only needed for this export.
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Result', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const widths = xlsxColumnWidths(result);
  sheet.columns = result.columns.map((_, i) => ({ key: `c${i}`, width: widths[i] }));
  const header = sheet.addRow([...result.columns]);
  header.font = { bold: true };
  for (const row of result.rows) {
    // exceljs writes a JS string as a string cell; only {formula} objects become formulas, and we never create one.
    sheet.addRow(row.map(xlsxCellValue));
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}
