/**
 * Pure mapping from monitor query results to the shapes the webview shows.
 * Drivers return numbers as strings for big types, so every number goes through toNumber.
 */
import type { BlockingEdge, DatabaseSize, NamedValue, SessionInfo } from '../../shared/monitorProtocol';
import type { CellValue, QueryResult } from '../../shared/types';

/** Longest query text sent to the webview; longer texts are cut so a huge statement cannot flood it. */
export const MAX_QUERY_TEXT = 20_000;

export type Row = Readonly<Record<string, CellValue>>;

/** Turns a result into rows keyed by lower-case column name. */
export function toRecords(result: Pick<QueryResult, 'columns' | 'rows'>): Row[] {
  const names = result.columns.map((c) => c.toLowerCase());
  return result.rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i] ?? null])));
}

export function toNumber(value: CellValue | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

export function toBool(value: CellValue | undefined): boolean {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

function clip(text: string): string {
  return text.length > MAX_QUERY_TEXT ? `${text.slice(0, MAX_QUERY_TEXT)}…` : text;
}

/** Rows of the PostgreSQL pg_stat_activity query in queries.ts. */
export function mapPgSessions(result: Pick<QueryResult, 'columns' | 'rows'>): SessionInfo[] {
  return toRecords(result).flatMap((r) => {
    const id = toNumber(r.pid);
    if (id === null) return [];
    const ms = toNumber(r.duration_ms);
    return [
      {
        id,
        user: toText(r.usename),
        database: toText(r.datname),
        application: toText(r.application_name),
        client: toText(r.client),
        state: toText(r.state),
        waitEvent: toText(r.wait),
        command: '',
        queryStart: toText(r.query_start),
        durationSeconds: ms === null ? null : Math.max(0, ms / 1000),
        query: clip(toText(r.query)),
        isSelf: toBool(r.is_self),
      },
    ];
  });
}

/** Rows of information_schema.PROCESSLIST. Sleeping threads have no running statement, so no duration. */
export function mapMysqlSessions(result: Pick<QueryResult, 'columns' | 'rows'>): SessionInfo[] {
  return toRecords(result).flatMap((r) => {
    const id = toNumber(r.id);
    if (id === null) return [];
    const command = toText(r.command);
    const time = toNumber(r.time);
    return [
      {
        id,
        user: toText(r.user),
        database: toText(r.db),
        application: '',
        client: toText(r.host),
        state: toText(r.state),
        waitEvent: '',
        command,
        queryStart: '',
        durationSeconds: command === 'Sleep' ? null : time,
        query: clip(toText(r.info)),
        isSelf: toBool(r.is_self),
      },
    ];
  });
}

/** Rows with blocked_id, blocking_id, lock and wait_seconds columns (every lock query aliases to these). */
export function mapBlockingEdges(result: Pick<QueryResult, 'columns' | 'rows'>): BlockingEdge[] {
  return toRecords(result).flatMap((r) => {
    const blockedId = toNumber(r.blocked_id);
    const blockingId = toNumber(r.blocking_id);
    if (blockedId === null || blockingId === null || blockedId === blockingId) return [];
    return [{ blockedId, blockingId, lock: toText(r.lock), waitSeconds: toNumber(r.wait_seconds) }];
  });
}

export function mapDatabaseSizes(result: Pick<QueryResult, 'columns' | 'rows'>): DatabaseSize[] {
  return toRecords(result)
    .map((r) => ({ name: toText(r.name), bytes: toNumber(r.bytes) ?? 0 }))
    .filter((d) => d.name !== '')
    .sort((a, b) => b.bytes - a.bytes);
}

/** SHOW GLOBAL STATUS rows (Variable_name, Value) as a lookup. */
export function statusMap(result: Pick<QueryResult, 'columns' | 'rows'>): ReadonlyMap<string, string> {
  return new Map(result.rows.map((row) => [toText(row[0]).toLowerCase(), toText(row[1])]));
}

/** InnoDB buffer pool hit ratio: share of logical reads served without going to disk. */
export function innodbHitRatio(status: ReadonlyMap<string, string>): number | null {
  const requests = toNumber(status.get('innodb_buffer_pool_read_requests'));
  const reads = toNumber(status.get('innodb_buffer_pool_reads'));
  if (requests === null || reads === null || requests <= 0) return null;
  return Math.min(1, Math.max(0, 1 - reads / requests));
}

/** MySQL status variables shown on the Server tab, in display order. */
export const MYSQL_STATUS_VARS: readonly string[] = [
  'Uptime',
  'Threads_connected',
  'Threads_running',
  'Max_used_connections',
  'Questions',
  'Slow_queries',
  'Aborted_connects',
  'Aborted_clients',
  'Innodb_buffer_pool_read_requests',
  'Innodb_buffer_pool_reads',
  'Innodb_row_lock_waits',
  'Innodb_row_lock_time',
  'Bytes_received',
  'Bytes_sent',
];

export function pickStats(status: ReadonlyMap<string, string>, names: readonly string[]): NamedValue[] {
  return names.flatMap((name) => {
    const value = status.get(name.toLowerCase());
    return value === undefined ? [] : [{ name, value }];
  });
}
