/**
 * Messages between the extension host and the Backup & Restore webview.
 * Option values from the webview are re-validated on the host before any process starts.
 */
import type { Dialect } from './types';

export type PgDumpFormat = 'plain' | 'custom' | 'directory' | 'tar';
export type DumpContent = 'all' | 'schema' | 'data';

export interface PgBackupOptions {
  readonly kind: 'postgres';
  readonly format: PgDumpFormat;
  readonly content: DumpContent;
  readonly includeSchemas: readonly string[];
  readonly excludeSchemas: readonly string[];
  readonly includeTables: readonly string[];
  readonly excludeTables: readonly string[];
  readonly noOwner: boolean;
  /** Plain format only: emit DROP statements before CREATE. */
  readonly clean: boolean;
  /** With clean: DROP … IF EXISTS. */
  readonly ifExists: boolean;
}

export interface MysqlBackupOptions {
  readonly kind: 'mysql';
  readonly singleTransaction: boolean;
  readonly routines: boolean;
  readonly triggers: boolean;
  readonly events: boolean;
  readonly noData: boolean;
  /** Empty means every table. */
  readonly tables: readonly string[];
}

export interface SqliteBackupOptions {
  readonly kind: 'sqlite';
}

export type BackupOptions = PgBackupOptions | MysqlBackupOptions | SqliteBackupOptions;

/** How a PostgreSQL dump is restored: archives through pg_restore, plain SQL through psql. */
export type PgRestoreFormat = 'auto' | 'plain' | 'archive';

export interface RestoreOptions {
  /** PostgreSQL only. */
  readonly pgFormat: PgRestoreFormat;
  /** pg_restore: drop objects before recreating them. */
  readonly clean: boolean;
  readonly ifExists: boolean;
  readonly noOwner: boolean;
  /** Run the whole restore in one transaction (pg_restore / psql). */
  readonly singleTransaction: boolean;
}

export interface BackupRequest {
  readonly database: string;
  readonly outputPath: string;
  readonly options: BackupOptions;
}

export interface RestoreRequest {
  readonly database: string;
  readonly inputPath: string;
  readonly options: RestoreOptions;
}

export interface ToolStatus {
  /** Setting suffix, e.g. "pgDumpPath". */
  readonly setting: string;
  /** Command or path that will be run. */
  readonly command: string;
  readonly found: boolean;
  /** First line of `--version`, or the error. */
  readonly detail: string;
}

export type BackupMode = 'backup' | 'restore';
export type PathPurpose = 'output' | 'input';

export type BackupHostMessage =
  | {
      readonly type: 'init';
      readonly mode: BackupMode;
      readonly dialect: Dialect;
      readonly connectionName: string;
      readonly environment: 'none' | 'development' | 'staging' | 'production';
      readonly readOnly: boolean;
      readonly database: string;
      readonly databases: readonly string[];
      readonly schemas: readonly string[];
      readonly tables: readonly string[];
      readonly tools: readonly ToolStatus[];
    }
  | { readonly type: 'catalog'; readonly database: string; readonly schemas: readonly string[]; readonly tables: readonly string[] }
  | { readonly type: 'pickedPath'; readonly purpose: PathPurpose; readonly path: string }
  | { readonly type: 'started'; readonly mode: BackupMode; readonly commandLine: string }
  | { readonly type: 'output'; readonly lines: readonly string[] }
  | {
      readonly type: 'finished';
      readonly mode: BackupMode;
      readonly ok: boolean;
      readonly cancelled: boolean;
      readonly exitCode: number | null;
      readonly message: string;
      readonly path: string;
    }
  | { readonly type: 'rejected'; readonly message: string };

export type BackupWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'loadCatalog'; readonly database: string }
  | { readonly type: 'pickPath'; readonly purpose: PathPurpose; readonly directory: boolean; readonly suggestedName: string }
  | { readonly type: 'backup'; readonly request: BackupRequest }
  | { readonly type: 'restore'; readonly request: RestoreRequest }
  | { readonly type: 'cancel' }
  | { readonly type: 'openSettings' }
  | { readonly type: 'reveal'; readonly path: string };
