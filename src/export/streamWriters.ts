import type { CellValue, RowSink } from '../shared/types';
import { delimitedLine, jsonKeys, rowObject, xlsxCellValue, xlsxColumnWidths, xlsxSheetName } from './format';

/** Formats "Run Query to File" can write. */
export type FileFormat = 'csv' | 'tsv' | 'json' | 'jsonl' | 'xlsx';

export interface FileFormatInfo {
  readonly format: FileFormat;
  readonly label: string;
  readonly extension: string;
}

export const FILE_FORMATS: readonly FileFormatInfo[] = [
  { format: 'csv', label: 'CSV', extension: 'csv' },
  { format: 'tsv', label: 'TSV (tab-separated)', extension: 'tsv' },
  { format: 'json', label: 'JSON (array of objects)', extension: 'json' },
  { format: 'jsonl', label: 'JSON Lines (one object per line)', extension: 'jsonl' },
  { format: 'xlsx', label: 'Excel workbook', extension: 'xlsx' },
];

/** The format a file name's extension asks for, e.g. "out.tsv" -> tsv. Undefined when unknown. */
export function formatFromPath(filePath: string): FileFormat | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(filePath)?.[1]?.toLowerCase();
  if (extension === 'ndjson') return 'jsonl';
  return FILE_FORMATS.find((info) => info.extension === extension)?.format;
}

/** Where text goes. A returned promise means "buffer full: wait before writing more". */
export interface TextOutput {
  write(chunk: string): void | Promise<void>;
  /** Flushes and closes the destination. */
  close(): Promise<void>;
}

/** A RowSink that writes to a file. `finish` completes the file; `abort` closes it after a failure. */
export interface FileWriter extends RowSink {
  finish(): Promise<void>;
  abort(): Promise<void>;
}

/** Text for each part of a text format: before the rows, one row, between rows, and after them. */
interface TextFormat {
  header(columns: readonly string[]): string;
  row(cells: readonly CellValue[], first: boolean): string;
  footer(wroteHeader: boolean): string;
}

function delimited(delimiter: string): TextFormat {
  return {
    header: (columns) => delimitedLine(columns, delimiter),
    row: (cells) => delimitedLine(cells, delimiter),
    footer: () => '',
  };
}

function jsonFormat(lines: boolean): TextFormat {
  let keys: string[] = [];
  return {
    header: (columns) => {
      keys = jsonKeys(columns);
      return lines ? '' : '[';
    },
    row: (cells, first) => {
      const object = JSON.stringify(rowObject(keys, cells));
      return lines ? `${object}\n` : `${first ? '\n' : ',\n'}  ${object}`;
    },
    // A JSON array file is always valid JSON, even for a statement that returned no columns.
    footer: (wroteHeader) => (lines ? '' : `${wroteHeader ? '' : '['}\n]\n`),
  };
}

const TEXT_FORMATS: Readonly<Record<Exclude<FileFormat, 'xlsx'>, () => TextFormat>> = {
  csv: () => delimited(','),
  tsv: () => delimited('\t'),
  json: () => jsonFormat(false),
  jsonl: () => jsonFormat(true),
};

/** Writes rows as CSV, TSV, a JSON array or JSON Lines, passing the output's back-pressure on. */
export function textWriter(format: Exclude<FileFormat, 'xlsx'>, output: TextOutput): FileWriter {
  const text = TEXT_FORMATS[format]();
  let wroteHeader = false;
  let first = true;
  return {
    columns(names) {
      wroteHeader = true;
      return output.write(text.header(names));
    },
    row(cells) {
      const chunk = text.row(cells, first);
      first = false;
      return output.write(chunk);
    },
    async finish() {
      const footer = text.footer(wroteHeader);
      if (footer) await output.write(footer);
      await output.close();
    },
    abort: () => output.close().catch(() => undefined),
  };
}

/** Rows kept before the first sheet row is written, to size the columns. */
const WIDTH_SAMPLE_ROWS = 200;
/** How often the workbook writer yields, so the zip stream can drain. */
const XLSX_YIELD_ROWS = 1000;

interface SheetWriter {
  addRow(values: unknown[]): { font?: unknown; commit(): void };
  columns: unknown;
  commit(): void;
}

/**
 * Writes an .xlsx file with exceljs's streaming workbook writer: rows are committed as they come,
 * so only the first few (kept to size the columns) are held in memory.
 */
export async function xlsxWriter(filePath: string, sheetName: string): Promise<FileWriter> {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: filePath, useStyles: true });
  const sheet = workbook.addWorksheet(xlsxSheetName(sheetName), { views: [{ state: 'frozen', ySplit: 1 }] }) as unknown as SheetWriter;
  let columns: readonly string[] = [];
  let sample: (readonly CellValue[])[] | null = [];
  let written = 0;

  const writeRow = (cells: readonly CellValue[]) => sheet.addRow(cells.map(xlsxCellValue)).commit();
  /** Sizes the columns from the sample, then writes the header and the sampled rows. */
  const start = () => {
    if (sample === null) return;
    const widths = xlsxColumnWidths({ columns, rows: sample });
    sheet.columns = columns.map((_, i) => ({ key: `c${i}`, width: widths[i] }));
    const header = sheet.addRow([...columns]);
    header.font = { bold: true };
    header.commit();
    sample.forEach(writeRow);
    sample = null;
  };

  return {
    columns(names) {
      columns = [...names];
    },
    row(cells) {
      if (sample !== null && sample.length < WIDTH_SAMPLE_ROWS) {
        sample.push(cells);
        return;
      }
      start();
      writeRow(cells);
      written += 1;
      return written % XLSX_YIELD_ROWS === 0 ? new Promise<void>((resolve) => setImmediate(resolve)) : undefined;
    },
    async finish() {
      start();
      sheet.commit();
      await workbook.commit();
    },
    async abort() {
      await workbook.commit().catch(() => undefined);
    },
  };
}
