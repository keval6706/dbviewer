/**
 * Turns file text into a table of raw values. Pure, so it is unit-tested without VS Code.
 */
import Papa from 'papaparse';
import type { CsvDelimiter, RawValue } from '../../shared/importProtocol';

export interface ParsedTable {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly RawValue[])[];
}

/** Names for file columns: blanks become "Column N" and duplicates get a numeric suffix. */
export function uniqueColumnNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw, i) => {
    const base = raw.trim() || `Column ${i + 1}`;
    const count = seen.get(base.toLowerCase()) ?? 0;
    seen.set(base.toLowerCase(), count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

/**
 * Builds a table from rows of cells. With a header, the first row names the columns;
 * rows longer than the header add "Column N" columns, shorter ones are padded with null.
 */
export function tableFromRows(cells: readonly (readonly RawValue[])[], hasHeader: boolean): ParsedTable {
  const header = hasHeader && cells.length ? cells[0].map((v) => v ?? '') : [];
  const body = hasHeader ? cells.slice(1) : cells;
  const width = body.reduce((max, row) => Math.max(max, row.length), header.length);
  const names = Array.from({ length: width }, (_, i) => header[i] ?? '');
  const rows = body.map((row) => (row.length === width ? row : Array.from({ length: width }, (_, i) => row[i] ?? null)));
  return { columns: uniqueColumnNames(names), rows };
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parses CSV or TSV. 'auto' lets papaparse guess the delimiter from the first lines.
 * Throws with the row number when the file is malformed beyond repair (e.g. an unclosed quote).
 */
export function parseDelimited(text: string, delimiter: CsvDelimiter, hasHeader: boolean): ParsedTable {
  const result = Papa.parse<string[]>(stripBom(text), {
    delimiter: delimiter === 'auto' ? '' : delimiter,
    header: false,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  });
  // Delimiter guessing "errors" only mean papaparse fell back to a comma; quote errors are real.
  const fatal = result.errors.find((e) => e.type === 'Quotes');
  if (fatal) {
    throw new Error(`The file is not valid CSV near row ${(fatal.row ?? 0) + 1}: ${fatal.message}.`);
  }
  return tableFromRows(result.data, hasHeader);
}

/** JSON cell value as text: objects and arrays as JSON, null stays null. */
export function jsonCellText(value: unknown): RawValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  return JSON.stringify(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Objects to a table; columns are every key, in the order first seen. */
export function tableFromObjects(objects: readonly unknown[]): ParsedTable {
  const keys = new Map<string, number>();
  objects.forEach((item, i) => {
    if (!isPlainObject(item)) {
      throw new Error(`Item ${i + 1} is not a JSON object. Import expects an array of objects or one object per line.`);
    }
    for (const key of Object.keys(item)) {
      if (!keys.has(key)) keys.set(key, keys.size);
    }
  });
  const names = [...keys.keys()];
  const rows = objects.map((item) => names.map((key) => jsonCellText((item as Record<string, unknown>)[key])));
  return { columns: uniqueColumnNames(names), rows };
}

/** Parses a JSON array of objects, or NDJSON (one object per line). */
export function parseJsonRecords(text: string): ParsedTable {
  const body = stripBom(text).trim();
  if (!body) {
    return { columns: [], rows: [] };
  }
  if (body.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch (error) {
      throw new Error(`The file is not valid JSON: ${(error as Error).message}`);
    }
    return tableFromObjects(parsed as unknown[]);
  }
  const objects = body.split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as unknown];
    } catch (error) {
      throw new Error(`Line ${i + 1} is not valid JSON: ${(error as Error).message}`);
    }
  });
  return tableFromObjects(objects);
}
