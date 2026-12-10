/**
 * Messages between the extension host and the "Import Data" webview.
 * The file is read and parsed on the host; the webview only sees a preview and sends back a mapping.
 */
import type { ColumnInfo, Dialect } from './types';

export type ImportFileFormat = 'csv' | 'tsv' | 'json' | 'xlsx';

/** Where a target column's value comes from. */
export type ColumnSource =
  | { readonly kind: 'file'; readonly index: number }
  /** Left out of the INSERT, so the column default applies. */
  | { readonly kind: 'skip' }
  | { readonly kind: 'null' }
  | { readonly kind: 'constant'; readonly value: string };

/** One entry per target column, in table order. */
export type ColumnMapping = readonly ColumnSource[];

export type CsvDelimiter = 'auto' | ',' | ';' | '\t' | '|';

export interface ParseOptions {
  readonly hasHeader: boolean;
  readonly delimiter: CsvDelimiter;
  /** xlsx: sheet name; empty means the first sheet. */
  readonly sheet: string;
}

export interface ImportOptions {
  /** 'replace' deletes every existing row first, in the same transaction when possible. */
  readonly mode: 'insert' | 'replace';
  readonly batchSize: number;
  readonly onError: 'stop' | 'skip';
  /** Treat empty text from the file as NULL. */
  readonly emptyAsNull: boolean;
  /** Commit after each batch instead of once at the end (for very large files). */
  readonly commitPerBatch: boolean;
}

export const DEFAULT_IMPORT_OPTIONS: ImportOptions = {
  mode: 'insert',
  batchSize: 500,
  onError: 'stop',
  emptyAsNull: true,
  commitPerBatch: false,
};

export const MAX_BATCH_SIZE = 10000;

/** A raw value read from the file: text, or null when the file itself had no value (JSON null, empty sheet cell). */
export type RawValue = string | null;

export interface ImportTarget {
  readonly connectionName: string;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
  readonly readOnly: boolean;
  readonly dialect: Dialect;
  readonly database: string;
  readonly schema: string;
  readonly table: string;
  readonly columns: readonly ColumnInfo[];
}

export interface ParsedFileInfo {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly format: ImportFileFormat;
  readonly sheets: readonly string[];
  readonly options: ParseOptions;
  readonly columns: readonly string[];
  readonly preview: readonly (readonly RawValue[])[];
  readonly totalRows: number;
  /** Suggested mapping (auto-matched by name). */
  readonly mapping: ColumnMapping;
}

export interface ImportRowError {
  /** 1-based data row number in the file (header not counted). 0 when not tied to a row. */
  readonly row: number;
  readonly message: string;
}

export interface ImportSummary {
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly inserted: number;
  readonly skipped: number;
  readonly deleted: number | null;
  readonly errors: readonly ImportRowError[];
  /** More errors happened than are listed. */
  readonly moreErrors: number;
  readonly durationMs: number;
  /** Plain-language outcome, e.g. "Nothing was saved". */
  readonly message: string;
}

export interface ImportProgress {
  readonly processed: number;
  readonly total: number;
  readonly inserted: number;
  readonly skipped: number;
}

export type ImportHostMessage =
  | { readonly type: 'target'; readonly target: ImportTarget }
  | { readonly type: 'targetError'; readonly message: string }
  | { readonly type: 'parsing'; readonly fileName: string }
  | { readonly type: 'file'; readonly file: ParsedFileInfo }
  | { readonly type: 'fileError'; readonly message: string }
  | { readonly type: 'progress'; readonly progress: ImportProgress }
  | { readonly type: 'done'; readonly summary: ImportSummary };

export type ImportWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'pickFile' }
  | { readonly type: 'reparse'; readonly options: ParseOptions }
  | { readonly type: 'start'; readonly mapping: ColumnMapping; readonly options: ImportOptions }
  | { readonly type: 'cancel' };
