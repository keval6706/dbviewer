/**
 * File columns to table columns: auto-matching, validation of the webview's mapping and options,
 * and turning a file row into INSERT parameters. Pure, so it is unit-tested without VS Code.
 */
import {
  MAX_BATCH_SIZE,
  type ColumnMapping,
  type ColumnSource,
  type CsvDelimiter,
  type ImportOptions,
  type ParseOptions,
  type RawValue,
} from '../../shared/importProtocol';
import type { CellValue, ColumnInfo } from '../../shared/types';

function loose(name: string): string {
  return name.toLowerCase().replace(/[\s_\-.]+/g, '');
}

/**
 * Suggests a source for each table column: a file column with the same name ignoring case,
 * then one that matches ignoring spaces, underscores and dashes too. Unmatched columns are skipped.
 */
export function autoMatch(fileColumns: readonly string[], tableColumns: readonly ColumnInfo[]): ColumnMapping {
  const used = new Set<number>();
  const find = (target: string, key: (name: string) => string): number =>
    fileColumns.findIndex((name, i) => !used.has(i) && key(name) === key(target));
  return tableColumns.map((column): ColumnSource => {
    let index = find(column.name, (n) => n.trim().toLowerCase());
    if (index < 0) index = find(column.name, loose);
    if (index < 0) return { kind: 'skip' };
    used.add(index);
    return { kind: 'file', index };
  });
}

const MAX_CONSTANT_LENGTH = 1_000_000;

function parseSource(raw: unknown, fileColumnCount: number): ColumnSource {
  const source = raw as { kind?: unknown; index?: unknown; value?: unknown } | null;
  switch (source?.kind) {
    case 'skip':
      return { kind: 'skip' };
    case 'null':
      return { kind: 'null' };
    case 'constant':
      if (typeof source.value !== 'string' || source.value.length > MAX_CONSTANT_LENGTH) {
        throw new Error('A constant value is missing or too long.');
      }
      return { kind: 'constant', value: source.value };
    case 'file':
      if (!Number.isInteger(source.index) || (source.index as number) < 0 || (source.index as number) >= fileColumnCount) {
        throw new Error('A mapping refers to a file column that does not exist.');
      }
      return { kind: 'file', index: source.index as number };
    default:
      throw new Error('The column mapping is not valid.');
  }
}

/** Checks a mapping sent by the webview against the table and file. Throws a user-facing message. */
export function validateMapping(raw: unknown, tableColumns: readonly ColumnInfo[], fileColumnCount: number): ColumnMapping {
  if (!Array.isArray(raw) || raw.length !== tableColumns.length) {
    throw new Error('The column mapping does not match the table. Reopen the import and try again.');
  }
  const mapping = raw.map((source) => parseSource(source, fileColumnCount));
  if (mapping.every((source) => source.kind === 'skip')) {
    throw new Error('Map at least one table column to a file column, NULL or a constant.');
  }
  return mapping;
}

/** Checks the import options sent by the webview. Throws a user-facing message. */
export function validateOptions(raw: unknown): ImportOptions {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (o.mode !== 'insert' && o.mode !== 'replace') throw new Error('Choose an import mode.');
  if (o.onError !== 'stop' && o.onError !== 'skip') throw new Error('Choose what happens on an error.');
  if (!Number.isInteger(o.batchSize) || (o.batchSize as number) < 1 || (o.batchSize as number) > MAX_BATCH_SIZE) {
    throw new Error(`Batch size must be a whole number from 1 to ${MAX_BATCH_SIZE}.`);
  }
  if (typeof o.emptyAsNull !== 'boolean' || typeof o.commitPerBatch !== 'boolean') {
    throw new Error('The import options are not valid.');
  }
  return {
    mode: o.mode,
    onError: o.onError,
    batchSize: o.batchSize as number,
    emptyAsNull: o.emptyAsNull,
    commitPerBatch: o.commitPerBatch,
  };
}

const DELIMITERS: readonly CsvDelimiter[] = ['auto', ',', ';', '\t', '|'];

export function validateParseOptions(raw: unknown): ParseOptions {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (typeof o.hasHeader !== 'boolean' || typeof o.sheet !== 'string' || !DELIMITERS.includes(o.delimiter as CsvDelimiter)) {
    throw new Error('The file options are not valid.');
  }
  return { hasHeader: o.hasHeader, delimiter: o.delimiter as CsvDelimiter, sheet: o.sheet };
}

function isBooleanType(dataType: string): boolean {
  const type = dataType.trim().toLowerCase();
  return /^bool/.test(type) || /^tinyint\(1\)/.test(type);
}

const TRUE_TEXT = /^(true|t|yes|y|1|on)$/i;
const FALSE_TEXT = /^(false|f|no|n|0|off)$/i;

/** Converts text for a column: booleans become true/false so MySQL TINYINT(1) and SQLite accept them too. */
export function convertValue(column: ColumnInfo, value: RawValue, emptyAsNull: boolean): CellValue {
  if (value === null || (emptyAsNull && value === '')) return null;
  if (isBooleanType(column.dataType)) {
    const text = value.trim();
    if (TRUE_TEXT.test(text)) return true;
    if (FALSE_TEXT.test(text)) return false;
  }
  return value;
}

/** Table columns that appear in the INSERT (everything not skipped). */
export function insertColumns(mapping: ColumnMapping, tableColumns: readonly ColumnInfo[]): ColumnInfo[] {
  return tableColumns.filter((_, i) => mapping[i].kind !== 'skip');
}

/** Values for one file row, in the order of insertColumns(). */
export function rowParams(
  row: readonly RawValue[],
  mapping: ColumnMapping,
  tableColumns: readonly ColumnInfo[],
  emptyAsNull: boolean,
): CellValue[] {
  const values: CellValue[] = [];
  mapping.forEach((source, i) => {
    const column = tableColumns[i];
    if (source.kind === 'file') values.push(convertValue(column, row[source.index] ?? null, emptyAsNull));
    else if (source.kind === 'constant') values.push(convertValue(column, source.value, false));
    else if (source.kind === 'null') values.push(null);
  });
  return values;
}
