/**
 * Row limits, cancellation, timeouts and edit conflicts against the Postgres and MySQL containers.
 * Start them first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { QueryCancelledError } from '../../src/adapters/queryControl';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { buildEditStatements } from '../../src/sql/dialect';
import { MY, PG } from './targets';

interface Case {
  readonly name: string;
  readonly create: () => DatabaseAdapter;
  readonly schema: string;
  /** Returns about a million rows, far more than any limit used here. */
  readonly bigQuery: string;
  readonly sleep: (seconds: number) => string;
  readonly ddl: readonly string[];
}

const cases: Case[] = [
  {
    name: 'PostgreSQL',
    create: () => new PostgresAdapter(PG),
    schema: 'public',
    bigQuery: 'SELECT g, md5(g::text) FROM generate_series(1, 2000000) AS g',
    sleep: (s) => `SELECT pg_sleep(${s})`,
    ddl: [
      'DROP TABLE IF EXISTS ds_conflict',
      'CREATE TABLE ds_conflict (id integer PRIMARY KEY, name text NOT NULL, note text)',
      "INSERT INTO ds_conflict VALUES (1, 'Ann', NULL)",
    ],
  },
  {
    name: 'MySQL',
    create: () => new MysqlAdapter(MY),
    schema: 'ds_test',
    bigQuery:
      'SELECT a.n * 10000 + b.n * 100 + c.n AS n, MD5(a.n) FROM ' +
      '(WITH RECURSIVE s(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM s WHERE n < 99) SELECT n FROM s) a, ' +
      '(WITH RECURSIVE s(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM s WHERE n < 99) SELECT n FROM s) b, ' +
      '(WITH RECURSIVE s(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM s WHERE n < 99) SELECT n FROM s) c',
    sleep: (s) => `SELECT SLEEP(${s})`,
    ddl: [
      'DROP TABLE IF EXISTS ds_conflict',
      'CREATE TABLE ds_conflict (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL, note VARCHAR(50) NULL)',
      "INSERT INTO ds_conflict VALUES (1, 'Ann', NULL)",
    ],
  },
];

for (const c of cases) {
  describe(`${c.name} long-running queries`, () => {
    let adapter: DatabaseAdapter;
    const table = { schema: c.schema, name: 'ds_conflict' };

    beforeAll(async () => {
      adapter = c.create();
      await adapter.connect();
      for (const sql of c.ddl) await adapter.query(sql, [], { maxRows: 10 });
    });

    afterAll(async () => {
      await adapter.query('DROP TABLE IF EXISTS ds_conflict', [], { maxRows: 1 }).catch(() => undefined);
      await adapter.close();
    });

    it('stops a huge result at the row limit without buffering it, and stays usable', async () => {
      const started = performance.now();
      const result = await adapter.query(c.bigQuery, [], { maxRows: 500 });
      expect(result.rows).toHaveLength(500);
      expect(result.truncated).toBe(true);
      expect(result.columns).toHaveLength(2);
      expect(performance.now() - started).toBeLessThan(10_000);
      expect(Number((await adapter.query('SELECT 1', [], { maxRows: 1 })).rows[0][0])).toBe(1);
    });

    it('cancels a running statement when asked, and stays usable', async () => {
      const controller = new AbortController();
      const running = adapter.query(c.sleep(30), [], { maxRows: 1, signal: controller.signal });
      setTimeout(() => controller.abort(), 300);
      const started = performance.now();
      await expect(running).rejects.toBeInstanceOf(QueryCancelledError);
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(adapter.isAlive()).toBe(true);
      expect(Number((await adapter.query('SELECT 2', [], { maxRows: 1 })).rows[0][0])).toBe(2);
    });

    it('cancels a statement that runs past the timeout', async () => {
      await expect(adapter.query(c.sleep(30), [], { maxRows: 1, timeoutMs: 500 })).rejects.toThrow(/longer than 1 s|longer than 0 s/);
      expect(Number((await adapter.query('SELECT 3', [], { maxRows: 1 })).rows[0][0])).toBe(3);
    });

    it('reports only the last statement of a multi-statement string', async () => {
      if (adapter.dialect !== 'postgres') return;
      const result = await adapter.query("SELECT 1; UPDATE ds_conflict SET note = note WHERE id = 1", [], { maxRows: 10 });
      expect(result.columns).toEqual([]);
      expect(result.rows).toEqual([]);
      expect(result.affectedRows).toBe(1);
    });

    it('refuses to overwrite a value someone else changed since it was loaded', async () => {
      // Another session changes the name after we loaded "Ann".
      await adapter.query("UPDATE ds_conflict SET name = 'Annie' WHERE id = 1", [], { maxRows: 1 });
      const stale = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: { name: 'Anna' }, expected: { name: 'Ann' } },
      ]);
      await expect(adapter.executeInTransaction(stale)).rejects.toThrow(/changed or deleted by someone else/);
      const fresh = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: { name: 'Anna', note: 'x' }, expected: { name: 'Annie', note: null } },
      ]);
      expect(await adapter.executeInTransaction(fresh)).toBe(1);
      const row = await adapter.query('SELECT name, note FROM ds_conflict WHERE id = 1', [], { maxRows: 1 });
      expect(row.rows).toEqual([['Anna', 'x']]);
    });
  });
}
