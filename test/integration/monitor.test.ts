/**
 * Monitor queries and session actions against the Postgres and MySQL containers.
 * Start them first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import {
  fetchLocks,
  fetchServerInfo,
  fetchSessions,
  readSqliteFileInfo,
  runIntegrityCheck,
  runSessionAction,
  selfSessionId,
} from '../../src/features/monitor/collect';
import { MY, PG } from './targets';

interface Case {
  readonly name: string;
  readonly create: () => DatabaseAdapter;
  readonly sleep: string;
  readonly table: string;
  readonly ddl: readonly string[];
  readonly begin: string;
}

const cases: Case[] = [
  {
    name: 'PostgreSQL',
    create: () => new PostgresAdapter(PG),
    sleep: 'SELECT pg_sleep(30) AS ds_monitor_probe',
    table: 'ds_monitor_lock',
    ddl: ['DROP TABLE IF EXISTS ds_monitor_lock', 'CREATE TABLE ds_monitor_lock (id int PRIMARY KEY, v int)', 'INSERT INTO ds_monitor_lock VALUES (1, 0)'],
    begin: 'BEGIN',
  },
  {
    name: 'MySQL',
    create: () => new MysqlAdapter(MY),
    sleep: 'SELECT SLEEP(30) AS ds_monitor_probe',
    table: 'ds_monitor_lock',
    ddl: ['DROP TABLE IF EXISTS ds_monitor_lock', 'CREATE TABLE ds_monitor_lock (id INT PRIMARY KEY, v INT) ENGINE=InnoDB', 'INSERT INTO ds_monitor_lock VALUES (1, 0)'],
    begin: 'START TRANSACTION',
  },
];

const ONE = { maxRows: 10 };

async function waitFor<T>(probe: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await probe();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Timed out waiting for the condition');
}

for (const c of cases) {
  describe(`${c.name} monitor`, () => {
    let monitor: DatabaseAdapter;
    const others: DatabaseAdapter[] = [];

    async function another(): Promise<DatabaseAdapter> {
      const adapter = c.create();
      await adapter.connect();
      others.push(adapter);
      return adapter;
    }

    beforeAll(async () => {
      monitor = c.create();
      await monitor.connect();
      for (const sql of c.ddl) await monitor.query(sql, [], ONE);
    });

    afterAll(async () => {
      await Promise.all(others.map((a) => a.close().catch(() => undefined)));
      await monitor.query(`DROP TABLE IF EXISTS ${c.table}`, [], ONE).catch(() => undefined);
      await monitor.close();
    });

    it('lists sessions and marks its own', async () => {
      const sessions = await fetchSessions(monitor);
      const self = await selfSessionId(monitor);
      expect(sessions.find((s) => s.isSelf)?.id).toBe(self);
      expect(sessions.filter((s) => s.isSelf)).toHaveLength(1);
    });

    it('sees a long-running query in another session, cancels it, and the query ends', async () => {
      const worker = await another();
      const workerId = await selfSessionId(worker);
      const running = worker.query(c.sleep, [], ONE).then(
        () => 'finished',
        () => 'failed',
      );
      const seen = await waitFor(async () =>
        (await fetchSessions(monitor)).find((s) => s.id === workerId && s.query.includes('ds_monitor_probe')),
      );
      expect(seen.isSelf).toBe(false);
      const outcome = await runSessionAction(monitor, 'cancel', workerId as number);
      expect(outcome.ok).toBe(true);
      const started = Date.now();
      const ended = await running;
      expect(Date.now() - started).toBeLessThan(5_000);
      // Postgres reports the cancel as an error; MySQL's KILL QUERY makes SLEEP() return 1 early.
      expect(['failed', 'finished']).toContain(ended);
      const after = (await fetchSessions(monitor)).find((s) => s.id === workerId);
      expect(after?.query.includes('ds_monitor_probe') && (after.durationSeconds ?? 0) > 0 && after.state === 'active').toBeFalsy();
    });

    it('refuses to act on its own session or a session that does not exist', async () => {
      const self = (await selfSessionId(monitor)) as number;
      expect((await runSessionAction(monitor, 'terminate', self)).ok).toBe(false);
      expect((await runSessionAction(monitor, 'cancel', 2_000_000_000)).message).toMatch(/no longer exists/);
    });

    it('shows a blocked → blocking chain and clears it when the blocker is terminated', async () => {
      const holder = await another();
      const waiter = await another();
      const holderId = (await selfSessionId(holder)) as number;
      const waiterId = (await selfSessionId(waiter)) as number;
      await holder.query(c.begin, [], ONE);
      await holder.query(`UPDATE ${c.table} SET v = 1 WHERE id = 1`, [], ONE);
      const waiting = waiter.query(`UPDATE ${c.table} SET v = 2 WHERE id = 1`, [], ONE).then(
        () => 'updated',
        (error: unknown) => String(error),
      );
      const locks = await waitFor(async () => {
        const snapshot = await fetchLocks(monitor);
        if (!snapshot.available) return snapshot;
        return snapshot.edges.some((e) => e.blockedId === waiterId) ? snapshot : undefined;
      });
      if (!locks.available) {
        // The test login may lack access to lock tables on MySQL; the message must say why.
        expect(c.name).toBe('MySQL');
        expect(locks.message).toMatch(/not available/);
      } else {
        expect(locks.chains).toContainEqual({ ids: [waiterId, holderId], cycle: false });
        expect(locks.heads[0]).toEqual({ id: holderId, waiting: 1 });
      }
      expect((await runSessionAction(monitor, 'terminate', holderId)).ok).toBe(true);
      expect(await waiting).toBe('updated');
      await waitFor(async () => ((await fetchSessions(monitor)).some((s) => s.id === holderId) ? undefined : true));
    });

    it('reports server information', async () => {
      const info = await fetchServerInfo(monitor);
      expect(info.version).toMatch(/\d+\.\d+/);
      expect(info.uptimeSeconds).toBeGreaterThan(0);
      expect(info.connectionsUsed).toBeGreaterThan(0);
      expect(info.connectionsMax).toBeGreaterThan(0);
      expect(info.databases.map((d) => d.name)).toContain('ds_test');
      expect(info.stats.length).toBeGreaterThan(0);
    });
  });
}

describe('SQLite file information', () => {
  const dir = mkdtempSync(join(tmpdir(), 'data-studio-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads the header from disk and runs an integrity check', async () => {
    const filePath = join(dir, 'monitor.db');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(filePath, '');
    const adapter = new SqliteAdapter({ filePath, wasmPath: resolve('node_modules/sql.js/dist/sql-wasm.wasm') });
    await adapter.connect();
    await adapter.query('CREATE TABLE t (a TEXT)', [], ONE);
    await adapter.query("INSERT INTO t VALUES ('x')", [], ONE);
    const info = await readSqliteFileInfo(filePath);
    expect(info.pageSize).toBeGreaterThan(0);
    expect(info.pageCount).toBeGreaterThan(0);
    expect(info.journalMode).toBe('rollback journal');
    expect(info.sizeBytes).toBe((info.pageSize as number) * (info.pageCount as number));
    expect(await runIntegrityCheck(adapter)).toEqual({ ok: true, messages: ['ok'] });
    await adapter.close();
  });
});

describe('MySQL lock chains with a login that can read sys', () => {
  // Root of the throwaway test container (docker-compose.test.yml); ds_test cannot read the lock tables.
  const ROOT = { ...MY, user: 'root', password: 'ds_test_root_pw' };
  const adapters: DatabaseAdapter[] = [];
  const open = async (options = MY) => {
    const adapter = new MysqlAdapter(options);
    await adapter.connect();
    adapters.push(adapter);
    return adapter;
  };
  afterAll(async () => {
    await adapters[0]?.query('DROP TABLE IF EXISTS ds_test.ds_monitor_sys', [], ONE).catch(() => undefined);
    await Promise.all(adapters.map((a) => a.close().catch(() => undefined)));
  });

  it('reads waits from sys.innodb_lock_waits', async () => {
    const root = await open(ROOT);
    await root.query('CREATE TABLE IF NOT EXISTS ds_test.ds_monitor_sys (id INT PRIMARY KEY, v INT) ENGINE=InnoDB', [], ONE);
    await root.query('REPLACE INTO ds_test.ds_monitor_sys VALUES (1, 0)', [], ONE);
    const holder = await open();
    const waiter = await open();
    const holderId = (await selfSessionId(holder)) as number;
    const waiterId = (await selfSessionId(waiter)) as number;
    await holder.query('START TRANSACTION', [], ONE);
    await holder.query('UPDATE ds_monitor_sys SET v = 1 WHERE id = 1', [], ONE);
    const waiting = waiter.query('UPDATE ds_monitor_sys SET v = 2 WHERE id = 1', [], ONE).then(() => 'updated', String);
    const locks = await waitFor(async () => {
      const snapshot = await fetchLocks(root);
      return snapshot.available && snapshot.edges.some((e) => e.blockedId === waiterId) ? snapshot : undefined;
    });
    expect(locks.available && locks.source).toBe('sys.innodb_lock_waits');
    expect(locks.available && locks.chains).toContainEqual({ ids: [waiterId, holderId], cycle: false });
    expect((await runSessionAction(root, 'terminate', holderId)).ok).toBe(true);
    expect(await waiting).toBe('updated');
  });
});
