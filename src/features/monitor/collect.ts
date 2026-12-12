/**
 * Runs the monitor queries on an adapter. Free of VS Code APIs so integration tests can use it directly.
 */
import { stat, open } from 'node:fs/promises';
import type { DatabaseAdapter } from '../../adapters/types';
import type { LockSnapshot, ServerInfo, SessionAction, SessionInfo, SqliteFileInfo } from '../../shared/monitorProtocol';
import { DIALECT_NAME, isFileDialect } from '../../shared/dialects';
import { errorMessage } from '../../util/errors';
import { buildChains, headBlockers } from './blocking';
import {
  innodbHitRatio,
  mapBlockingEdges,
  mapDatabaseSizes,
  mapMysqlSessions,
  mapPgSessions,
  MYSQL_STATUS_VARS,
  pickStats,
  statusMap,
  toNumber,
  toRecords,
  toText,
} from './mapping';
import * as q from './queries';
import { parseSqliteHeader, SQLITE_HEADER_BYTES } from './sqliteHeader';

const MAX_ROWS = 5_000;
const TIMEOUT_MS = 15_000;

function run(adapter: DatabaseAdapter, sql: string, params: readonly (string | number)[] = []) {
  return adapter.query(sql, params, { maxRows: MAX_ROWS, timeoutMs: TIMEOUT_MS });
}

function serverDialect(adapter: DatabaseAdapter): 'postgres' | 'mysql' {
  if (isFileDialect(adapter.dialect)) {
    throw new Error(`${DIALECT_NAME[adapter.dialect]} has no server sessions.`);
  }
  return adapter.dialect;
}

export async function fetchSessions(adapter: DatabaseAdapter): Promise<SessionInfo[]> {
  return serverDialect(adapter) === 'postgres'
    ? mapPgSessions(await run(adapter, q.PG_SESSIONS))
    : mapMysqlSessions(await run(adapter, q.MYSQL_SESSIONS));
}

function snapshot(edges: ReturnType<typeof mapBlockingEdges>, source: string): LockSnapshot {
  return { available: true, edges, chains: buildChains(edges), heads: headBlockers(edges), source };
}

export async function fetchLocks(adapter: DatabaseAdapter): Promise<LockSnapshot> {
  if (serverDialect(adapter) === 'postgres') {
    return snapshot(mapBlockingEdges(await run(adapter, q.PG_LOCKS)), 'pg_locks / pg_blocking_pids');
  }
  const failures: string[] = [];
  for (const { source, sql } of q.MYSQL_LOCK_SOURCES) {
    try {
      return snapshot(mapBlockingEdges(await run(adapter, sql)), source);
    } catch (error) {
      failures.push(`${source}: ${errorMessage(error)}`);
    }
  }
  return {
    available: false,
    message:
      'Lock information is not available on this server or for this login. It needs read access to ' +
      `sys, performance_schema or information_schema.INNODB_LOCK_WAITS.\n${failures.join('\n')}`,
  };
}

async function pgServerInfo(adapter: DatabaseAdapter): Promise<ServerInfo> {
  const [main] = toRecords(await run(adapter, q.PG_SERVER));
  const settings = toRecords(await run(adapter, q.PG_SETTINGS)).map((r) => ({ name: toText(r.name), value: toText(r.value) }));
  const databases = mapDatabaseSizes(await run(adapter, q.PG_DATABASE_SIZES));
  const counters = [
    { name: 'Transactions committed', value: toText(main?.commits) },
    { name: 'Transactions rolled back', value: toText(main?.rollbacks) },
    { name: 'Deadlocks', value: toText(main?.deadlocks) },
    { name: 'Temporary files written', value: toText(main?.temp_written) },
  ];
  return {
    version: toText(main?.version),
    uptimeSeconds: toNumber(main?.uptime),
    connectionsUsed: toNumber(main?.used),
    connectionsMax: toNumber(main?.max),
    cacheHitRatio: toNumber(main?.hit),
    databases,
    stats: [...counters, ...settings],
  };
}

async function mysqlServerInfo(adapter: DatabaseAdapter): Promise<ServerInfo> {
  const [main] = toRecords(await run(adapter, q.MYSQL_SERVER));
  const status = statusMap(await run(adapter, q.MYSQL_STATUS));
  const databases = mapDatabaseSizes(await run(adapter, q.MYSQL_DATABASE_SIZES));
  return {
    version: toText(main?.version),
    uptimeSeconds: toNumber(status.get('uptime')),
    connectionsUsed: toNumber(status.get('threads_connected')),
    connectionsMax: toNumber(main?.max),
    cacheHitRatio: innodbHitRatio(status),
    databases,
    stats: pickStats(status, MYSQL_STATUS_VARS),
  };
}

export function fetchServerInfo(adapter: DatabaseAdapter): Promise<ServerInfo> {
  return serverDialect(adapter) === 'postgres' ? pgServerInfo(adapter) : mysqlServerInfo(adapter);
}

export interface ActionOutcome {
  readonly ok: boolean;
  readonly message: string;
}

/** Session id of the adapter's own connection. */
export async function selfSessionId(adapter: DatabaseAdapter): Promise<number | null> {
  const result = await run(adapter, q.selfIdQuery(serverDialect(adapter)));
  return toNumber(result.rows[0]?.[0]);
}

/**
 * Cancels or terminates a session after checking that it still exists, is a client session
 * listed by the monitor, and is not the monitor's own connection.
 */
export async function runSessionAction(adapter: DatabaseAdapter, action: SessionAction, id: number): Promise<ActionOutcome> {
  const dialect = serverDialect(adapter);
  if (!q.isValidSessionId(id)) {
    return { ok: false, message: 'Invalid session id.' };
  }
  const self = await selfSessionId(adapter);
  if (self === id) {
    return { ok: false, message: 'That is the monitor’s own connection; it cannot be cancelled or terminated from here.' };
  }
  const sessions = await fetchSessions(adapter);
  if (!sessions.some((s) => s.id === id)) {
    return { ok: false, message: `Session ${id} no longer exists.` };
  }
  const statement = q.buildSessionAction(dialect, action, id);
  const result = await run(adapter, statement.sql, statement.params as (string | number)[]);
  const verb = action === 'cancel' ? 'Cancel' : 'Terminate';
  if (dialect === 'postgres' && result.rows[0]?.[0] !== true && result.rows[0]?.[0] !== 't') {
    return { ok: false, message: `${verb} request for session ${id} was not delivered; the session may have ended.` };
  }
  return { ok: true, message: action === 'cancel' ? `Cancel request sent to session ${id}.` : `Session ${id} terminated.` };
}

export async function readSqliteFileInfo(filePath: string): Promise<SqliteFileInfo> {
  const info = await stat(filePath);
  const handle = await open(filePath, 'r');
  const header = Buffer.alloc(SQLITE_HEADER_BYTES);
  try {
    await handle.read(header, 0, SQLITE_HEADER_BYTES, 0);
  } finally {
    await handle.close();
  }
  const parsed = parseSqliteHeader(header);
  if (!parsed) {
    throw new Error(`${filePath} is not a SQLite database.`);
  }
  const wal = await stat(`${filePath}-wal`).catch(() => undefined);
  return {
    filePath,
    sizeBytes: info.size,
    modified: info.mtime.toISOString(),
    pageSize: parsed.pageSize,
    pageCount: parsed.pageCount,
    journalMode: parsed.journalMode,
    encoding: parsed.encoding,
    userVersion: parsed.userVersion,
    sqliteVersion: parsed.sqliteVersion,
    walBytes: wal?.isFile() ? wal.size : null,
  };
}

/** PRAGMA integrity_check returns the single row "ok" when the file is sound. */
export async function runIntegrityCheck(adapter: DatabaseAdapter): Promise<{ ok: boolean; messages: string[] }> {
  const result = await adapter.query('PRAGMA integrity_check', [], { maxRows: 200 });
  const messages = result.rows.map((row) => toText(row[0]));
  return { ok: messages.length === 1 && messages[0] === 'ok', messages };
}
