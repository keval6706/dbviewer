/**
 * Reads a sheet of an .xlsx workbook into raw text values with exceljs.
 */
import type { CellValue as ExcelValue, Workbook } from 'exceljs';
import type { RawValue } from '../../shared/importProtocol';
import { tableFromRows, type ParsedTable } from './parse';

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/**
 * Spreadsheet dates are stored without a zone and exceljs reads them as UTC,
 * so the UTC fields are the wall-clock values the user typed.
 */
export function excelDateText(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  const h = date.getUTCHours();
  const m = date.getUTCMinutes();
  const s = date.getUTCSeconds();
  const ms = date.getUTCMilliseconds();
  if (h === 0 && m === 0 && s === 0 && ms === 0) return day;
  return `${day} ${pad(h)}:${pad(m)}:${pad(s)}${ms ? `.${pad(ms, 3)}` : ''}`;
}

/** Text of one exceljs cell value: formulas give their cached result, rich text its plain text. */
export function excelCellText(value: ExcelValue | undefined): RawValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return excelDateText(value);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('error' in value) return null;
  if ('formula' in value || 'sharedFormula' in value) {
    return excelCellText((value as { result?: ExcelValue }).result);
  }
  if ('hyperlink' in value) {
    const text = (value as { text?: unknown }).text;
    return typeof text === 'string' ? text : excelCellText(text as ExcelValue);
  }
  return JSON.stringify(value);
}

export async function loadWorkbook(bytes: Uint8Array): Promise<Workbook> {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch (error) {
    throw new Error(`The file is not a readable .xlsx workbook: ${(error as Error).message}`);
  }
  return workbook;
}

export function sheetNames(workbook: Workbook): string[] {
  return workbook.worksheets.map((sheet) => sheet.name);
}

/** Reads one sheet (the first when `name` is empty). Empty rows are dropped. */
export function readSheet(workbook: Workbook, name: string, hasHeader: boolean): ParsedTable {
  const sheet = name ? workbook.getWorksheet(name) : workbook.worksheets[0];
  if (!sheet) {
    throw new Error(name ? `The workbook has no sheet named "${name}".` : 'The workbook has no sheets.');
  }
  const cells: RawValue[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: RawValue[] = [];
    // row.values is 1-based; index 0 is always empty.
    const raw = Array.isArray(row.values) ? row.values : [];
    for (let i = 1; i < raw.length; i++) {
      values.push(excelCellText(raw[i] as ExcelValue | undefined));
    }
    if (values.some((v) => v !== null && v !== '')) {
      cells.push(values);
    }
  });
  return tableFromRows(cells, hasHeader);
}
