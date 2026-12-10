/**
 * Messages between the extension host and the Monitor webview.
 * The host validates every incoming message; session ids from the webview are checked before use.
 */
import type { Dialect } from './types';

export type MonitorTab = 'sessions' | 'locks' | 'server' | 'file';

/** One server session (PostgreSQL backend or MySQL thread). Fields a dialect lacks are empty strings. */
export interface SessionInfo {
  readonly id: number;
  readonly user: string;
  readonly database: string;
  /** PostgreSQL application_name. */
  readonly application: string;
  /** Client address and port, or MySQL host. */
  readonly client: string;
  /** PostgreSQL state (active, idle…) or MySQL state text. */
  readonly state: string;
  /** PostgreSQL wait event, e.g. "Lock: transactionid". */
  readonly waitEvent: string;
  /** MySQL command (Query, Sleep…). */
  readonly command: string;
  /** When the current (or last) query started, as the server reports it. */
  readonly queryStart: string;
  /** How long the current statement has run; null when idle. */
  readonly durationSeconds: number | null;
  readonly query: string;
  /** The monitor's own session; it cannot be cancelled or terminated from here. */
  readonly isSelf: boolean;
}

/** One "session A waits for session B" relation. */
export interface BlockingEdge {
  readonly blockedId: number;
  readonly blockingId: number;
  /** What the blocked session waits for, e.g. "relation AccessExclusiveLock on public.orders". */
  readonly lock: string;
  readonly waitSeconds: number | null;
}

/** A blocked session followed by the sessions it waits on, ending at a session that is not blocked. */
export interface BlockingChain {
  readonly ids: readonly number[];
  /** True when the chain loops back on itself (a deadlock the server has not resolved yet). */
  readonly cycle: boolean;
}

export interface HeadBlocker {
  readonly id: number;
  /** Sessions waiting on it directly or indirectly. */
  readonly waiting: number;
}

export type LockSnapshot =
  | {
      readonly available: true;
      readonly edges: readonly BlockingEdge[];
      readonly chains: readonly BlockingChain[];
      readonly heads: readonly HeadBlocker[];
      /** Where the data came from, e.g. "sys.innodb_lock_waits". */
      readonly source: string;
    }
  | { readonly available: false; readonly message: string };

export interface NamedValue {
  readonly name: string;
  readonly value: string;
}

export interface DatabaseSize {
  readonly name: string;
  readonly bytes: number;
}

export interface ServerInfo {
  readonly version: string;
  readonly uptimeSeconds: number | null;
  readonly connectionsUsed: number | null;
  readonly connectionsMax: number | null;
  /** 0–1; PostgreSQL block cache, MySQL InnoDB buffer pool. */
  readonly cacheHitRatio: number | null;
  readonly databases: readonly DatabaseSize[];
  readonly stats: readonly NamedValue[];
}

export interface SqliteFileInfo {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly modified: string;
  readonly pageSize: number | null;
  readonly pageCount: number | null;
  readonly journalMode: string;
  readonly encoding: string;
  readonly userVersion: number | null;
  readonly sqliteVersion: string;
  /** Size of the -wal file next to the database, when there is one. */
  readonly walBytes: number | null;
}

export type SessionAction = 'cancel' | 'terminate';

export type MonitorHostMessage =
  | {
      readonly type: 'init';
      readonly dialect: Dialect;
      readonly connectionName: string;
      readonly database: string;
      readonly environment: 'none' | 'development' | 'staging' | 'production';
      readonly readOnly: boolean;
      readonly refreshSeconds: number;
    }
  | { readonly type: 'sessions'; readonly sessions: readonly SessionInfo[]; readonly at: string }
  | { readonly type: 'locks'; readonly locks: LockSnapshot; readonly at: string }
  | { readonly type: 'server'; readonly info: ServerInfo; readonly at: string }
  | { readonly type: 'file'; readonly info: SqliteFileInfo; readonly at: string }
  | { readonly type: 'integrity'; readonly ok: boolean; readonly messages: readonly string[] }
  | { readonly type: 'error'; readonly tab: MonitorTab; readonly message: string }
  | { readonly type: 'actionResult'; readonly ok: boolean; readonly message: string }
  /** The connection was closed elsewhere; auto-refresh pauses so it is not silently reopened. */
  | { readonly type: 'disconnected' };

export type MonitorWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'refresh'; readonly tab: MonitorTab }
  | { readonly type: 'sessionAction'; readonly action: SessionAction; readonly id: number }
  | { readonly type: 'integrityCheck' };
