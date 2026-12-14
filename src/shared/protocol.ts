/**
 * Messages exchanged between the extension host and the webviews.
 * The host validates every incoming message; the webview is not trusted to build SQL.
 */
import type { ColumnLayout } from './columnLayout';
import type { FieldErrors } from './connectionRules';
import type { CellValue, ColumnInfo, Dialect, QueryErrorDetail, QueryResult, RowEdit, ServerMessage, TableRef } from './types';

export type ExportFormat = 'csv' | 'json' | 'xlsx';

export interface SortState {
  readonly column: string;
  readonly descending: boolean;
}

export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'isNull'
  | 'notNull';

export interface ColumnFilter {
  readonly column: string;
  readonly op: FilterOperator;
  /** Ignored for isNull/notNull; comma-separated for "in". */
  readonly value: string;
}

/** What the table tab is showing: column filters, a search across columns, and a raw WHERE. */
export interface TableQuery {
  readonly filters: readonly ColumnFilter[];
  readonly search: string;
  readonly where: string;
}

/** Most column filters one table query may have; checked by the host. */
export const MAX_TABLE_FILTERS = 20;

export const EMPTY_TABLE_QUERY: TableQuery = { filters: [], search: '', where: '' };

export interface SavedFilter {
  readonly name: string;
  readonly query: TableQuery;
}

export interface ForeignKeyLink {
  readonly name: string;
  readonly columns: readonly string[];
  readonly refSchema: string;
  readonly refTable: string;
  readonly refColumns: readonly string[];
}

/** A foreign key in another table that points at the open table ("Referenced by"). */
export interface ReferencingKey {
  /** Stable id within one table tab, used to address the key in later messages. */
  readonly id: string;
  readonly name: string;
  /** The referencing (child) table. */
  readonly schema: string;
  readonly table: string;
  /** Child columns, in key order. */
  readonly columns: readonly string[];
  /** Columns of the open table they reference, in the same order. */
  readonly refColumns: readonly string[];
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
  readonly query: TableQuery;
  readonly savedFilters: readonly SavedFilter[];
  /** Foreign keys of this table, so their cells can link to the referenced row. */
  readonly foreignKeys: readonly ForeignKeyLink[];
  readonly connectionName: string;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
  /** Hidden, pinned and reordered columns and widths remembered for this table; missing when none. */
  readonly columnLayout?: ColumnLayout;
}

/** Form values for the connection editor. Secrets are only sent from webview to host, never back. */
export interface ConnectionFormValues {
  readonly id: string;
  readonly name: string;
  /** Connection folder in the tree; empty or missing means ungrouped. */
  readonly folder?: string;
  readonly dialect: Dialect;
  readonly host: string;
  readonly port: string;
  readonly user: string;
  readonly database: string;
  readonly ssl: boolean;
  readonly sslVerify: boolean;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
  readonly readOnly: boolean;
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

/** A Host entry from ~/.ssh/config, offered as a suggestion for the SSH host field. */
export interface SshHostSuggestion {
  readonly alias: string;
  /** HostName, or the alias when the config has none. */
  readonly hostName: string;
  readonly user: string;
  /** Empty when the config sets no port. */
  readonly port: string;
  /** First IdentityFile, as written (may start with ~/). */
  readonly identityFile: string;
}

/** A result tab of the results panel, without its rows. */
export interface ResultTabInfo {
  readonly id: string;
  readonly title: string;
  /** Pinned tabs are kept when the next run replaces the others. */
  readonly pinned: boolean;
  /** The run (1, 2, …) and statement (0-based) that produced it. */
  readonly run: number;
  readonly statement: number;
}

export interface ResultTabData extends ResultTabInfo {
  readonly result: QueryResult;
}

/** Server messages of one statement of the last run, and its error if it failed. */
export interface StatementMessages {
  /** 0-based index of the statement in the run. */
  readonly statement: number;
  readonly sql: string;
  readonly title?: string;
  readonly messages: readonly ServerMessage[];
  readonly error?: QueryErrorDetail;
}

/** How many result tabs to close: one, every one but `id`, or all. */
export type CloseResultTabsMode = 'tab' | 'others' | 'all';

export type HostMessage =
  | {
      readonly type: 'queryResults';
      readonly title: string;
      /** Results of the last run. */
      readonly results: readonly QueryResult[];
      readonly error: string | null;
      readonly running: boolean;
      /** Every open result tab: pinned tabs from earlier runs, then the last run's. */
      readonly tabs?: readonly ResultTabData[];
      /** Number of the last run; it grows by one with each run. */
      readonly run?: number;
      /** Notices, warnings and the error of each statement of the last run. */
      readonly messages?: readonly StatementMessages[];
      /** The server's full description of `error`, when it came from the server. */
      readonly errorDetail?: QueryErrorDetail | null;
    }
  /** Result tabs were pinned, renamed or closed; rows are unchanged, so only the tab list is sent. */
  | { readonly type: 'resultTabs'; readonly tabs: readonly ResultTabInfo[] }
  /** Results tab: whether auto-refresh may re-run the last run; `reason` says why not. */
  | { readonly type: 'autoRefreshState'; readonly available: boolean; readonly reason: string | null }
  | { readonly type: 'tablePage'; readonly page: TablePage }
  | { readonly type: 'tableError'; readonly error: string }
  /** The table's saved filters changed; the grid and any unsaved edits stay as they are. */
  | { readonly type: 'savedFilters'; readonly filters: readonly SavedFilter[] }
  /** Show the table with this query (e.g. a followed foreign key); the webview loads it unless edits are pending. */
  | { readonly type: 'applyQuery'; readonly query: TableQuery }
  /** Answer to loadReferencedBy: foreign keys of other tables pointing at this one. */
  | { readonly type: 'referencedBy'; readonly keys: readonly ReferencingKey[]; readonly error: string | null }
  /** Answer to countReferences; count is null when counting failed or timed out. */
  | { readonly type: 'referenceCount'; readonly requestId: number; readonly keyId: string; readonly count: number | null; readonly error: string | null }
  | { readonly type: 'editPreview'; readonly statements: readonly string[]; readonly error: string | null }
  | { readonly type: 'editApplied'; readonly ok: boolean; readonly message: string }
  | { readonly type: 'connectionForm'; readonly values: ConnectionFormValues; readonly isNew: boolean; readonly hasPassword: boolean; readonly hasSshSecret: boolean }
  | { readonly type: 'formStatus'; readonly kind: 'error' | 'success' | 'info'; readonly messages: readonly string[]; readonly fieldErrors?: FieldErrors }
  | { readonly type: 'pickedPath'; readonly field: 'filePath' | 'sshKeyPath'; readonly path: string }
  /** Suggestions for the connection form: existing folders and ~/.ssh/config hosts. */
  | { readonly type: 'connectionFormOptions'; readonly folders: readonly string[]; readonly sshHosts: readonly SshHostSuggestion[] };

export type WebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'cancelQuery' }
  /** Results tab auto-refresh: run the last run again. The host re-checks that it is allowed. */
  | { readonly type: 'rerunQuery' }
  | { readonly type: 'openQuery' }
  | { readonly type: 'loadPage'; readonly offset: number; readonly sort: SortState | null; readonly query?: TableQuery }
  | { readonly type: 'saveFilter'; readonly name: string; readonly query: TableQuery }
  | { readonly type: 'deleteFilter'; readonly name: string }
  /** Table tab: remember how the grid shows its columns. An empty layout forgets it. The host validates it. */
  | { readonly type: 'saveColumnLayout'; readonly layout: ColumnLayout }
  | { readonly type: 'followForeignKey'; readonly name: string; readonly values: readonly CellValue[] }
  | { readonly type: 'loadReferencedBy' }
  /** values are the open row's values for the key's refColumns, in order. */
  | { readonly type: 'countReferences'; readonly requestId: number; readonly keyId: string; readonly values: readonly CellValue[] }
  | { readonly type: 'openReferences'; readonly keyId: string; readonly values: readonly CellValue[] }
  | { readonly type: 'previewEdits'; readonly edits: readonly RowEdit[] }
  | { readonly type: 'applyEdits'; readonly edits: readonly RowEdit[] }
  /** `tabId` (results tab) takes precedence over `resultIndex`. */
  | { readonly type: 'export'; readonly format: ExportFormat; readonly resultIndex: number; readonly tabId?: string }
  | { readonly type: 'pinResultTab'; readonly id: string; readonly pinned: boolean }
  | { readonly type: 'renameResultTab'; readonly id: string; readonly title: string }
  | { readonly type: 'closeResultTabs'; readonly mode: CloseResultTabsMode; readonly id?: string }
  | { readonly type: 'saveConnection'; readonly values: ConnectionFormValues }
  | { readonly type: 'testConnection'; readonly values: ConnectionFormValues }
  | { readonly type: 'pickPath'; readonly field: 'filePath' | 'sshKeyPath'; readonly dialect: Dialect }
  /** Fallback when navigator.clipboard is refused: the host writes the text to the clipboard. */
  | { readonly type: 'copyToClipboard'; readonly text: string };

/** Which screen the shared webview bundle should render. */
/** Which screen the shared webview bundle renders; see webview-ui/main.tsx. */
export type WebviewKind =
  | 'results'
  | 'table'
  | 'connection'
  | 'plan'
  | 'erd'
  | 'import'
  | 'compare'
  | 'monitor'
  | 'backup'
  | 'scripts'
  | 'fileOverview'
  | 'csvViewer';
