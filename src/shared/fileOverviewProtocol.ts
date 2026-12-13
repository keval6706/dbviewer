/**
 * Messages between the extension host and the file overview (the custom editor shown when a
 * SQLite, DuckDB or Parquet file is opened from the Explorer). The host validates every incoming message.
 */
import type { CellValue } from './types';

export type FileObjectKind = 'table' | 'view';

export interface FileObjectEntry {
  /** Names the object in messages; unique in its file. */
  readonly id: string;
  readonly schema: string;
  readonly name: string;
  readonly kind: FileObjectKind;
}

export interface FileDetails {
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  /** What reads the file, such as "SQLite 3.45.1" or "DuckDB 2.0.1". */
  readonly engine: string;
  readonly connectionName: string;
  /** True when the connection is kept only for this window (dataStudio.sqlite.saveOpenedFiles off). */
  readonly unsaved: boolean;
  readonly readOnly: boolean;
}

/** What would be downloaded, for the page shown while DuckDB is not installed. */
export interface EngineOffer {
  readonly version: string;
  /** "20 MB" */
  readonly downloadSize: string;
  readonly diskSize: string;
  /** Host name it comes from. */
  readonly source: string;
  /** Set when an engine is installed but the system refused to load it. */
  readonly loadError?: string;
}

export interface ParquetSummary {
  readonly rows: number;
  readonly rowGroups: number;
  /** The program that wrote the file; empty when the file does not say. */
  readonly createdBy: string;
}

export interface ParquetColumn {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
}

/** Figures of one top-level column, summed over its row groups and, for nested types, its parts. */
export interface ParquetColumnStats {
  readonly compressedBytes: number;
  /** Null when the file does not record it, or the column is nested. */
  readonly nullCount: number | null;
}

export interface ParquetStats {
  /** Compression codecs in use, most data first. */
  readonly codecs: readonly string[];
  /** In the order of the columns. */
  readonly columns: readonly ParquetColumnStats[];
}

export interface ParquetPreview {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
  /** Columns in the file; the preview may show only the first ones. */
  readonly totalColumns: number;
}

/** A part of the page that arrives after the rest. */
export type Loadable<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly value: T }
  | { readonly status: 'failed'; readonly message: string };

/** Another Data Studio editor that can open the file. */
export type OtherEditor = 'sqlite' | 'duckdb';

/** What the editor shows. */
export type FileOverviewState =
  | { readonly phase: 'loading'; readonly fileName: string }
  /** Not a file of the expected kind (or empty): offer the text editor, or the right editor, instead. */
  | { readonly phase: 'notDatabase'; readonly fileName: string; readonly message: string; readonly other?: OtherEditor }
  /** Could not be opened: corrupt, unreadable, locked, or not a local file. */
  | { readonly phase: 'error'; readonly fileName: string; readonly message: string; readonly detail: string }
  /** DuckDB is needed but not there. `busy` while the user answers or it downloads. */
  | {
      readonly phase: 'engineMissing';
      readonly fileName: string;
      readonly offer: EngineOffer;
      readonly busy: boolean;
      /** What came of the last try. */
      readonly notice?: string;
    }
  | { readonly phase: 'ready'; readonly file: FileDetails; readonly objects: readonly FileObjectEntry[] }
  | {
      readonly phase: 'parquet';
      readonly file: FileDetails;
      readonly summary: ParquetSummary;
      readonly columns: readonly ParquetColumn[];
      readonly stats: Loadable<ParquetStats>;
      readonly preview: Loadable<ParquetPreview>;
    };

/** Result of counting one table's rows: a number, or why there is none. */
export type RowCount =
  | { readonly status: 'done'; readonly rows: number }
  /** Counting stopped because the time budget for this refresh ran out. */
  | { readonly status: 'skipped' }
  | { readonly status: 'failed'; readonly message: string };

export type FileOverviewHostMessage =
  | { readonly type: 'state'; readonly state: FileOverviewState }
  | { readonly type: 'count'; readonly id: string; readonly count: RowCount };

export type FileOverviewWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'refresh' }
  /** Without an id: the file itself (Parquet). */
  | { readonly type: 'openObject'; readonly id?: string }
  | { readonly type: 'newQuery'; readonly id?: string }
  | { readonly type: 'exportData' }
  | { readonly type: 'erDiagram' }
  | { readonly type: 'showInConnections' }
  | { readonly type: 'openAsText' }
  | { readonly type: 'openWithOther' }
  | { readonly type: 'installEngine' };
