/**
 * Messages exchanged between the extension host and the webviews.
 * The host validates every incoming message; the webview is not trusted to build SQL.
 */
import type { FieldErrors } from './connectionRules';
import type { ColumnInfo, Dialect, QueryResult, RowEdit, TableRef } from './types';

export type ExportFormat = 'csv' | 'json';

export interface SortState {
  readonly column: string;
  readonly descending: boolean;
}

export interface TablePage {
  readonly table: TableRef;
  readonly dialect: Dialect;
  readonly columns: readonly ColumnInfo[];
  readonly result: QueryResult;
  readonly offset: number;
  readonly pageSize: number;
  readonly total: number | null;
  readonly sort: SortState | null;
  /** Primary-key columns used to address rows. Empty when the table cannot be edited. */
  readonly keyColumns: readonly string[];
  /** Why editing is off, shown to the user. Null when editing is allowed. */
  readonly readOnlyReason: string | null;
}

/** Form values for the connection editor. Secrets are only sent from webview to host, never back. */
export interface ConnectionFormValues {
  readonly id: string;
  readonly name: string;
  readonly dialect: Dialect;
  readonly host: string;
  readonly port: string;
  readonly user: string;
  readonly database: string;
  readonly ssl: boolean;
  readonly sslVerify: boolean;
  readonly filePath: string;
  readonly useSsh: boolean;
  readonly sshHost: string;
  readonly sshPort: string;
  readonly sshUser: string;
  readonly sshAuth: 'password' | 'privateKey';
  readonly sshKeyPath: string;
  /** Empty means "keep the saved value" when editing. */
  readonly password: string;
  readonly sshSecret: string;
  /** Explicitly remove the saved secret instead of keeping it. */
  readonly clearPassword: boolean;
  readonly clearSshSecret: boolean;
}

export type HostMessage =
  | { readonly type: 'queryResults'; readonly title: string; readonly results: readonly QueryResult[]; readonly error: string | null; readonly running: boolean }
  | { readonly type: 'tablePage'; readonly page: TablePage }
  | { readonly type: 'tableError'; readonly error: string }
  | { readonly type: 'editPreview'; readonly statements: readonly string[]; readonly error: string | null }
  | { readonly type: 'editApplied'; readonly ok: boolean; readonly message: string }
  | { readonly type: 'connectionForm'; readonly values: ConnectionFormValues; readonly isNew: boolean; readonly hasPassword: boolean; readonly hasSshSecret: boolean }
  | { readonly type: 'formStatus'; readonly kind: 'error' | 'success' | 'info'; readonly messages: readonly string[]; readonly fieldErrors?: FieldErrors }
  | { readonly type: 'pickedPath'; readonly field: 'filePath' | 'sshKeyPath'; readonly path: string };

export type WebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'cancelQuery' }
  | { readonly type: 'openQuery' }
  | { readonly type: 'loadPage'; readonly offset: number; readonly sort: SortState | null }
  | { readonly type: 'previewEdits'; readonly edits: readonly RowEdit[] }
  | { readonly type: 'applyEdits'; readonly edits: readonly RowEdit[] }
  | { readonly type: 'export'; readonly format: ExportFormat; readonly resultIndex: number }
  | { readonly type: 'saveConnection'; readonly values: ConnectionFormValues }
  | { readonly type: 'testConnection'; readonly values: ConnectionFormValues }
  | { readonly type: 'pickPath'; readonly field: 'filePath' | 'sshKeyPath'; readonly dialect: Dialect };

/** Which screen the shared webview bundle should render. */
export type WebviewKind = 'results' | 'table' | 'connection';
