/** Messages between the extension host and the CSV viewer. The file stays on the host; the page shows one part of it at a time. */
import type { CsvDelimiter } from './importProtocol';

/** File name endings the CSV viewer opens. */
export const CSV_EXTENSIONS = ['csv', 'tsv', 'tab'] as const;

export interface CsvOptions {
  readonly hasHeader: boolean;
  readonly delimiter: CsvDelimiter;
}

export interface CsvSort {
  /** Index into the file's columns. */
  readonly column: number;
  readonly descending: boolean;
}

/** Which rows to show. */
export interface CsvQuery {
  readonly offset: number;
  /** Shows only rows with this text in any cell; empty shows every row. */
  readonly search: string;
  readonly sort: CsvSort | null;
}

export const MAX_SEARCH_LENGTH = 1000;

export interface CsvFileInfo {
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly encoding: string;
  readonly options: CsvOptions;
  /** The character that separates the columns, also when it was detected. */
  readonly delimiter: string;
  readonly columns: readonly string[];
  /** Guessed from the first rows; undefined for text. */
  readonly columnTypes: readonly (string | undefined)[];
  /** More than columns.length when the file has too many to show. */
  readonly totalColumns: number;
  readonly totalRows: number;
  /** Something about the file's format the user should know. */
  readonly warning?: string;
  /** DuckDB can read files on this computer only. */
  readonly canQuery: boolean;
}

export interface CsvPage {
  readonly query: CsvQuery;
  readonly rows: readonly (readonly string[])[];
  /** Position of each row in the file, starting at 1. */
  readonly numbers: readonly number[];
  /** Rows that match the search. */
  readonly total: number;
  readonly pageSize: number;
}

export type CsvHostMessage =
  | { readonly type: 'loading'; readonly fileName: string }
  | { readonly type: 'file'; readonly file: CsvFileInfo; readonly page: CsvPage }
  | { readonly type: 'page'; readonly page: CsvPage }
  /** The query could not be run; the page shown before stays. */
  | { readonly type: 'queryFailed'; readonly message: string }
  | { readonly type: 'failed'; readonly fileName: string; readonly message: string; readonly canQuery: boolean };

export type CsvWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'reload' }
  | { readonly type: 'query'; readonly query: CsvQuery }
  | { readonly type: 'options'; readonly options: CsvOptions }
  | { readonly type: 'openAsText' }
  | { readonly type: 'queryWithDuckDB' }
  | { readonly type: 'copyToClipboard'; readonly text: string };
