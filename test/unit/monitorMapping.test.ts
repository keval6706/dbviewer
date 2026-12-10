import { describe, expect, it } from 'vitest';
import {
  innodbHitRatio,
  mapBlockingEdges,
  mapDatabaseSizes,
  mapMysqlSessions,
  mapPgSessions,
  MAX_QUERY_TEXT,
  pickStats,
  statusMap,
  toBool,
  toNumber,
} from '../../src/features/monitor/mapping';
import { buildSessionAction, isValidSessionId } from '../../src/features/monitor/queries';
import { isSqliteHeader, parseSqliteHeader } from '../../src/features/monitor/sqliteHeader';

describe('value helpers', () => {
  it('reads numbers that drivers return as text', () => {
    expect(toNumber('12.5')).toBe(12.5);
    expect(toNumber(null)).toBeNull();
    expect(toNumber('')).toBeNull();
    expect(toNumber('abc')).toBeNull();
  });

  it('reads booleans from Postgres, MySQL and text forms', () => {
    expect([true, 1, '1', 't', 'true'].map(toBool)).toEqual([true, true, true, true, true]);
    expect([false, 0, 'f', null].map(toBool)).toEqual([false, false, false, false]);
  });
});

describe('mapPgSessions', () => {
  const columns = ['pid', 'usename', 'datname', 'application_name', 'client', 'state', 'wait', 'query_start', 'duration_ms', 'query', 'is_self'];

  it('maps pg_stat_activity rows, converting milliseconds to seconds', () => {
    const sessions = mapPgSessions({
      columns,
      rows: [['42', 'ann', 'shop', 'psql', '10.0.0.1:5000', 'active', 'Lock: relation', '2026-01-01 10:00:00', '1500', 'SELECT 1', true]],
    });
    expect(sessions).toEqual([
      {
        id: 42,
        user: 'ann',
        database: 'shop',
        application: 'psql',
        client: '10.0.0.1:5000',
        state: 'active',
        waitEvent: 'Lock: relation',
        command: '',
        queryStart: '2026-01-01 10:00:00',
        durationSeconds: 1.5,
        query: 'SELECT 1',
        isSelf: true,
      },
    ]);
  });

  it('skips rows without a pid and cuts very long queries', () => {
    const long = 'x'.repeat(MAX_QUERY_TEXT + 10);
    const sessions = mapPgSessions({
      columns,
      rows: [
        [null, '', '', '', '', '', '', '', null, '', false],
        [7, '', '', '', '', 'idle', '', '', null, long, false],
      ],
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].durationSeconds).toBeNull();
    expect(sessions[0].query).toHaveLength(MAX_QUERY_TEXT + 1);
  });
});

describe('mapMysqlSessions', () => {
  it('maps PROCESSLIST and drops the duration of sleeping threads', () => {
    const sessions = mapMysqlSessions({
      columns: ['ID', 'USER', 'HOST', 'DB', 'COMMAND', 'TIME', 'STATE', 'INFO', 'IS_SELF'],
      rows: [
        [5, 'app', '10.0.0.2:3333', 'shop', 'Query', 12, 'executing', 'SELECT SLEEP(20)', 0],
        [6, 'app', '10.0.0.2:3334', null, 'Sleep', 300, '', null, 1],
      ],
    });
    expect(sessions[0]).toMatchObject({ id: 5, client: '10.0.0.2:3333', command: 'Query', durationSeconds: 12, query: 'SELECT SLEEP(20)', isSelf: false });
    expect(sessions[1]).toMatchObject({ id: 6, database: '', durationSeconds: null, query: '', isSelf: true });
  });
});

describe('mapBlockingEdges', () => {
  it('maps rows and ignores self-waits and incomplete rows', () => {
    const edges = mapBlockingEdges({
      columns: ['blocked_id', 'blocking_id', 'lock', 'wait_seconds'],
      rows: [
        ['3', '1', 'relation AccessExclusiveLock on t', '4.5'],
        [2, 2, '', null],
        [null, 1, '', null],
      ],
    });
    expect(edges).toEqual([{ blockedId: 3, blockingId: 1, lock: 'relation AccessExclusiveLock on t', waitSeconds: 4.5 }]);
  });
});

describe('server info helpers', () => {
  it('sorts database sizes largest first', () => {
    expect(mapDatabaseSizes({ columns: ['name', 'bytes'], rows: [['a', '10'], ['b', 200], ['', 5]] })).toEqual([
      { name: 'b', bytes: 200 },
      { name: 'a', bytes: 10 },
    ]);
  });

  it('computes the InnoDB hit ratio and picks status variables in order', () => {
    const status = statusMap({
      columns: ['Variable_name', 'Value'],
      rows: [
        ['Innodb_buffer_pool_read_requests', '1000'],
        ['Innodb_buffer_pool_reads', '10'],
        ['Uptime', '60'],
      ],
    });
    expect(innodbHitRatio(status)).toBeCloseTo(0.99);
    expect(innodbHitRatio(new Map())).toBeNull();
    expect(pickStats(status, ['Uptime', 'Missing'])).toEqual([{ name: 'Uptime', value: '60' }]);
  });
});

describe('session actions', () => {
  it('validates session ids', () => {
    expect([1, 123456].every(isValidSessionId)).toBe(true);
    expect([0, -1, 1.5, '1', Number.NaN, 2 ** 60].some(isValidSessionId)).toBe(false);
  });

  it('builds parameterized Postgres calls and validated MySQL KILL statements', () => {
    expect(buildSessionAction('postgres', 'cancel', 9)).toEqual({ sql: 'SELECT pg_cancel_backend($1::int)', params: [9] });
    expect(buildSessionAction('postgres', 'terminate', 9).sql).toContain('pg_terminate_backend');
    expect(buildSessionAction('mysql', 'cancel', 9)).toEqual({ sql: 'KILL QUERY 9', params: [] });
    expect(buildSessionAction('mysql', 'terminate', 9)).toEqual({ sql: 'KILL CONNECTION 9', params: [] });
    expect(() => buildSessionAction('mysql', 'cancel', Number('1; DROP TABLE x'))).toThrow(/Invalid session id/);
  });
});

describe('SQLite header', () => {
  function header(): Uint8Array {
    const bytes = new Uint8Array(100);
    bytes.set(new TextEncoder().encode('SQLite format 3\u0000'));
    const view = new DataView(bytes.buffer);
    view.setUint16(16, 4096);
    view.setUint8(18, 2);
    view.setUint32(28, 12);
    view.setUint32(56, 1);
    view.setInt32(60, 7);
    view.setUint32(96, 3_045_001);
    return bytes;
  }

  it('parses page size, count, WAL mode, encoding and versions', () => {
    expect(parseSqliteHeader(header())).toEqual({
      pageSize: 4096,
      pageCount: 12,
      journalMode: 'wal',
      encoding: 'UTF-8',
      userVersion: 7,
      sqliteVersion: '3.45.1',
    });
  });

  it('reads page size 1 as 65536 and rejects other files', () => {
    const bytes = header();
    new DataView(bytes.buffer).setUint16(16, 1);
    expect(parseSqliteHeader(bytes)?.pageSize).toBe(65_536);
    expect(parseSqliteHeader(new Uint8Array(100))).toBeNull();
    expect(isSqliteHeader(new TextEncoder().encode('SQLite'))).toBe(false);
  });
});
