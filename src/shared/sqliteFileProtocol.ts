/**
 * Messages between the extension host and the SQLite file overview (the custom editor shown when a
 * database file is opened from the Explorer). The host validates every incoming message.
 */

export type SqliteObjectKind = 'table' | 'view';

export interface SqliteObjectEntry {
  readonly name: string;
  readonly kind: SqliteObjectKind;
}

export interface SqliteFileDetails {
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  /** SQLite version that last wrote the file, from its header; the engine's version when absent. */
  readonly sqliteVersion: string;
  readonly connectionName: string;
  /** True when the connection is kept only for this window (dataStudio.sqlite.saveOpenedFiles off). */
  readonly unsaved: boolean;
  readonly readOnly: boolean;
}

/** What the editor shows. */
export type SqliteOverviewState =
  | { readonly phase: 'loading'; readonly fileName: string }
  /** Not a database (or empty): offer the text editor instead. */
  | { readonly phase: 'notDatabase'; readonly fileName: string; readonly message: string }
  /** Could not be opened: corrupt, unreadable, locked, or not a local file. */
  | { readonly phase: 'error'; readonly fileName: string; readonly message: string; readonly detail: string }
  | { readonly phase: 'ready'; readonly file: SqliteFileDetails; readonly objects: readonly SqliteObjectEntry[] };

/** Result of counting one table's rows: a number, or why there is none. */
export type RowCount =
  | { readonly status: 'done'; readonly rows: number }
  /** Counting stopped because the time budget for this refresh ran out. */
  | { readonly status: 'skipped' }
  | { readonly status: 'failed'; readonly message: string };

export type SqliteFileHostMessage =
  | { readonly type: 'state'; readonly state: SqliteOverviewState }
  | { readonly type: 'count'; readonly name: string; readonly count: RowCount };

export type SqliteFileWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'refresh' }
  | { readonly type: 'openObject'; readonly name: string }
  | { readonly type: 'newQuery'; readonly name?: string }
  | { readonly type: 'erDiagram' }
  | { readonly type: 'showInConnections' }
  | { readonly type: 'openAsText' };
