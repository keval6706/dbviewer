/**
 * Monitor SQL per dialect. Nothing here takes user input except session ids, which are
 * validated integers passed as parameters (PostgreSQL) or inlined after validation (MySQL KILL
 * cannot take a placeholder in every server version).
 */
import type { SessionAction } from '../../shared/monitorProtocol';
import type { CellValue, Dialect } from '../../shared/types';
import { MYSQL_STATUS_VARS } from './mapping';

export const PG_SESSIONS = `SELECT pid, usename, datname, application_name,
  CASE WHEN client_addr IS NOT NULL THEN host(client_addr) || ':' || client_port
       WHEN client_port = -1 THEN 'local socket' ELSE '' END AS client,
  state,
  COALESCE(wait_event_type || ': ' || wait_event, '') AS wait,
  to_char(query_start, 'YYYY-MM-DD HH24:MI:SS') AS query_start,
  CASE WHEN state = 'active' THEN EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000 END AS duration_ms,
  query,
  pid = pg_backend_pid() AS is_self
FROM pg_stat_activity
WHERE backend_type = 'client backend'
ORDER BY (state = 'active') DESC, query_start ASC NULLS LAST, pid`;

export const PG_LOCKS = `SELECT w.pid AS blocked_id, b.pid AS blocking_id,
  COALESCE(
    (SELECT string_agg(DISTINCT l.locktype || ' ' || l.mode || COALESCE(' on ' || l.relation::regclass::text, ''), ', ')
       FROM pg_locks l WHERE l.pid = w.pid AND NOT l.granted),
    COALESCE(w.wait_event_type || ': ' || w.wait_event, '')) AS "lock",
  EXTRACT(EPOCH FROM (clock_timestamp() - w.query_start)) AS wait_seconds
FROM pg_stat_activity w
CROSS JOIN LATERAL unnest(pg_blocking_pids(w.pid)) AS b(pid)
WHERE w.backend_type = 'client backend'`;

export const PG_SERVER = `SELECT version() AS version,
  EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time())) AS uptime,
  (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') AS used,
  current_setting('max_connections')::int AS max,
  (SELECT sum(blks_hit)::float8 / NULLIF(sum(blks_hit) + sum(blks_read), 0) FROM pg_stat_database) AS hit,
  (SELECT sum(xact_commit) FROM pg_stat_database) AS commits,
  (SELECT sum(xact_rollback) FROM pg_stat_database) AS rollbacks,
  (SELECT sum(deadlocks) FROM pg_stat_database) AS deadlocks,
  (SELECT pg_size_pretty(sum(temp_bytes)) FROM pg_stat_database) AS temp_written`;

export const PG_SETTINGS = `SELECT name, current_setting(name) AS value FROM pg_settings
WHERE name IN ('shared_buffers', 'work_mem', 'effective_cache_size', 'max_wal_size', 'server_encoding', 'TimeZone')
ORDER BY name`;

// Only databases this login may connect to: pg_database_size fails on the others.
export const PG_DATABASE_SIZES = `SELECT datname AS name, pg_database_size(datname) AS bytes FROM pg_database
WHERE datallowconn AND has_database_privilege(datname, 'CONNECT')`;

export const MYSQL_SESSIONS = `SELECT ID AS \`id\`, USER AS \`user\`, HOST AS \`host\`, DB AS \`db\`, COMMAND AS \`command\`,
  TIME AS \`time\`, STATE AS \`state\`, INFO AS \`info\`, ID = CONNECTION_ID() AS \`is_self\`
FROM information_schema.PROCESSLIST
ORDER BY (COMMAND = 'Sleep'), TIME DESC, ID`;

/** Tried in order: MySQL 8 sys schema, MySQL 8 performance_schema, then MySQL 5.7 / MariaDB information_schema. */
export const MYSQL_LOCK_SOURCES: readonly { readonly source: string; readonly sql: string }[] = [
  {
    source: 'sys.innodb_lock_waits',
    sql: `SELECT waiting_pid AS \`blocked_id\`, blocking_pid AS \`blocking_id\`,
  CONCAT_WS(' ', locked_type, waiting_lock_mode, 'on', locked_table) AS \`lock\`, wait_age_secs AS \`wait_seconds\`
FROM sys.innodb_lock_waits`,
  },
  {
    source: 'performance_schema.data_lock_waits',
    sql: `SELECT rt.PROCESSLIST_ID AS \`blocked_id\`, bt.PROCESSLIST_ID AS \`blocking_id\`,
  CONCAT_WS(' ', rl.LOCK_TYPE, rl.LOCK_MODE, 'on', CONCAT(rl.OBJECT_SCHEMA, '.', rl.OBJECT_NAME)) AS \`lock\`,
  NULL AS \`wait_seconds\`
FROM performance_schema.data_lock_waits w
JOIN performance_schema.threads rt ON rt.THREAD_ID = w.REQUESTING_THREAD_ID
JOIN performance_schema.threads bt ON bt.THREAD_ID = w.BLOCKING_THREAD_ID
LEFT JOIN performance_schema.data_locks rl ON rl.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID`,
  },
  {
    source: 'information_schema.INNODB_LOCK_WAITS',
    sql: `SELECT r.trx_mysql_thread_id AS \`blocked_id\`, b.trx_mysql_thread_id AS \`blocking_id\`,
  CONCAT_WS(' ', l.lock_type, l.lock_mode, 'on', l.lock_table) AS \`lock\`,
  TIMESTAMPDIFF(SECOND, r.trx_wait_started, NOW()) AS \`wait_seconds\`
FROM information_schema.INNODB_LOCK_WAITS w
JOIN information_schema.INNODB_TRX r ON r.trx_id = w.requesting_trx_id
JOIN information_schema.INNODB_TRX b ON b.trx_id = w.blocking_trx_id
LEFT JOIN information_schema.INNODB_LOCKS l ON l.lock_id = w.requested_lock_id`,
  },
];

export const MYSQL_SERVER = 'SELECT VERSION() AS `version`, @@max_connections AS `max`';

// The names are constants from this module, never user input.
export const MYSQL_STATUS = `SHOW GLOBAL STATUS WHERE Variable_name IN (${MYSQL_STATUS_VARS.map((v) => `'${v}'`).join(', ')})`;

export const MYSQL_DATABASE_SIZES = `SELECT table_schema AS \`name\`, SUM(data_length + index_length) AS \`bytes\`
FROM information_schema.TABLES GROUP BY table_schema`;

export function selfIdQuery(dialect: Exclude<Dialect, 'sqlite'>): string {
  return dialect === 'postgres' ? 'SELECT pg_backend_pid()' : 'SELECT CONNECTION_ID()';
}

export function isValidSessionId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

/** Builds the cancel or terminate statement for a session id that has already been validated. */
export function buildSessionAction(
  dialect: Exclude<Dialect, 'sqlite'>,
  action: SessionAction,
  id: number,
): { readonly sql: string; readonly params: readonly CellValue[] } {
  if (!isValidSessionId(id)) {
    throw new Error(`Invalid session id: ${String(id)}`);
  }
  if (dialect === 'postgres') {
    const fn = action === 'cancel' ? 'pg_cancel_backend' : 'pg_terminate_backend';
    return { sql: `SELECT ${fn}($1::int)`, params: [id] };
  }
  return { sql: action === 'cancel' ? `KILL QUERY ${id}` : `KILL CONNECTION ${id}`, params: [] };
}
