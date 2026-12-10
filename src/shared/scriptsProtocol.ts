/**
 * Messages between the host and the "Run SQL Script" panel (webview kind 'scripts').
 * The panel only displays progress; the host owns the SQL and validates every message.
 */

export type ScriptStatementStatus = 'pending' | 'running' | 'ok' | 'error' | 'skipped';

export interface ScriptStatement {
  readonly index: number;
  /** File name (no folder), for scripts that come from a folder. */
  readonly file: string;
  /** 1-based line of the statement in its file. */
  readonly line: number;
  readonly sql: string;
  readonly status: ScriptStatementStatus;
  /** Rows changed, when the driver reports it. */
  readonly affectedRows: number | null;
  /** Rows returned by a query (capped), null for statements that return none. */
  readonly rowCount: number | null;
  readonly durationMs: number | null;
  readonly error: string | null;
}

export interface ScriptOptions {
  readonly stopOnError: boolean;
  readonly transaction: boolean;
}

export type ScriptPhase = 'running' | 'done' | 'failed' | 'stopped';

export interface ScriptSummary {
  readonly phase: Exclude<ScriptPhase, 'running'>;
  readonly succeeded: number;
  readonly failed: number;
  readonly skipped: number;
  readonly durationMs: number;
  /** Set when the run used a transaction: whether it was committed. */
  readonly committed: boolean | null;
  readonly message: string;
}

export interface ScriptRunView {
  readonly title: string;
  readonly connectionName: string;
  readonly database: string;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
  readonly options: ScriptOptions;
  readonly statements: readonly ScriptStatement[];
  readonly summary: ScriptSummary | null;
}

export type ScriptsHostMessage =
  | { readonly type: 'run'; readonly run: ScriptRunView }
  | { readonly type: 'statement'; readonly statement: ScriptStatement }
  | { readonly type: 'summary'; readonly summary: ScriptSummary }
  | { readonly type: 'idle'; readonly message: string };

export type ScriptsWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'stop' }
  | { readonly type: 'rerun' }
  | { readonly type: 'runFolder' }
  | { readonly type: 'runFile' }
  | { readonly type: 'reveal'; readonly index: number };
