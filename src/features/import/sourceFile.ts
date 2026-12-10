/**
 * Loads an import file from disk (with a size limit) and parses it with the chosen options.
 * The bytes stay loaded so changing the header, delimiter or sheet re-parses without reading again.
 */
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { Workbook } from 'exceljs';
import type { ImportFileFormat, ParseOptions } from '../../shared/importProtocol';
import { parseDelimited, parseJsonRecords, type ParsedTable } from './parse';
import { loadWorkbook, readSheet, sheetNames } from './xlsxReader';

export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

const FORMATS: Record<string, ImportFileFormat> = {
  '.csv': 'csv',
  '.txt': 'csv',
  '.tsv': 'tsv',
  '.tab': 'tsv',
  '.json': 'json',
  '.ndjson': 'json',
  '.jsonl': 'json',
  '.xlsx': 'xlsx',
};

export function formatOf(path: string): ImportFileFormat | null {
  return FORMATS[extname(path).toLowerCase()] ?? null;
}

export function defaultParseOptions(format: ImportFileFormat): ParseOptions {
  return { hasHeader: true, delimiter: format === 'tsv' ? '\t' : 'auto', sheet: '' };
}

export interface SourceFile {
  readonly path: string;
  readonly fileName: string;
  readonly format: ImportFileFormat;
  readonly sizeBytes: number;
  readonly sheets: readonly string[];
  parse(options: ParseOptions): ParsedTable;
}

function sizeText(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** Reads the file. Throws a user-facing message for unknown types, oversize files and unreadable workbooks. */
export async function loadSourceFile(path: string): Promise<SourceFile> {
  const format = formatOf(path);
  if (!format) {
    throw new Error('Choose a .csv, .tsv, .json, .ndjson or .xlsx file.');
  }
  const info = await stat(path);
  if (info.size > MAX_IMPORT_BYTES) {
    throw new Error(
      `${basename(path)} is ${sizeText(info.size)}; files up to ${sizeText(MAX_IMPORT_BYTES)} can be imported. ` +
        'Split the file, or load it with the database\'s own bulk loader (COPY, LOAD DATA, .import).',
    );
  }
  const bytes = await readFile(path);
  const base = { path, fileName: basename(path), format, sizeBytes: info.size };
  if (format === 'xlsx') {
    const workbook: Workbook = await loadWorkbook(bytes);
    return { ...base, sheets: sheetNames(workbook), parse: (options) => readSheet(workbook, options.sheet, options.hasHeader) };
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  if (format === 'json') {
    return { ...base, sheets: [], parse: () => parseJsonRecords(text) };
  }
  return { ...base, sheets: [], parse: (options) => parseDelimited(text, options.delimiter, options.hasHeader) };
}
