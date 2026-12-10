/**
 * Script running and :name parameters against real databases.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { bindParameters } from '../../src/features/parameters/namedParameters';
import { runScript } from '../../src/features/scripts/scriptRunner';
import { buildStatements } from '../../src/features/scripts/scriptStatements';
import { PG } from './targets';

const opts = { maxRows: 100 };
const dir = mkdtempSync(join(tmpdir(), 'ds-scripts-'));
const sqliteFile = join(dir, 'scripts.db');
writeFileSync(sqliteFile, '');
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TABLE = 'ds_scripts_items';
const SCRIPT = `
CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
INSERT INTO ${TABLE} (id, name) VALUES (1, 'one; with semicolon'), (2, 'two');
UPDATE ${TABLE} SET name = 'TWO' WHERE id = 2;
SELECT * FROM ${TABLE} ORDER BY id;
`;

const statementsOf = (text: string) => buildStatements([{ name: 'script.sql', text }], false).statements.map((s) => s.sql);

const cases: { name: string; create: () => DatabaseAdapter; transactions: boolean }[] = [
  { name: 'PostgreSQL', create: () => new PostgresAdapter({ ...PG }), transactions: true },
  { name: 'SQLite', create: () => new SqliteAdapter({ filePath: sqliteFile, wasmPath }), transactions: false },
];

for (const c of cases) {
  describe(`${c.name} scripts`, () => {
    const adapter = c.create();
    const drop = () => adapter.query(`DROP TABLE IF EXISTS ${TABLE}`, [], opts);
    const names = async () => (await adapter.query(`SELECT name FROM ${TABLE} ORDER BY id`, [], opts)).rows.map((r) => r[0]);

    beforeAll(async () => {
      await adapter.connect();
    });
    beforeEach(drop);
    afterAll(async () => {
      await drop();
      await adapter.close();
    });

    it('runs a script and reports each statement', async () => {
      const result = await runScript({ adapter, statements: statementsOf(SCRIPT), options: { stopOnError: true, transaction: false } });
      expect(result.outcomes.map((o) => o.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
      expect(result.outcomes[1].affectedRows).toBe(2);
      expect(result.outcomes[2].affectedRows).toBe(1);
      expect(result.outcomes[3].rowCount).toBe(2);
      expect(result.summary.phase).toBe('done');
      expect(await names()).toEqual(['one; with semicolon', 'TWO']);
    });

    it('stops at the first error, keeping earlier work without a transaction', async () => {
      const script = `CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        INSERT INTO ${TABLE} VALUES (1, 'a');
        INSERT INTO ${TABLE} VALUES (1, 'duplicate');
        INSERT INTO ${TABLE} VALUES (3, 'c');`;
      const result = await runScript({ adapter, statements: statementsOf(script), options: { stopOnError: true, transaction: false } });
      expect(result.outcomes.map((o) => o.status)).toEqual(['ok', 'ok', 'error', 'skipped']);
      expect(result.outcomes[2].error).toBeTruthy();
      expect(await names()).toEqual(['a']);
    });

    it('continues after errors when asked', async () => {
      const script = `CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        INSERT INTO ${TABLE} VALUES (1, 'a');
        INSERT INTO ${TABLE} VALUES (1, 'duplicate');
        INSERT INTO ${TABLE} VALUES (3, 'c');`;
      const result = await runScript({ adapter, statements: statementsOf(script), options: { stopOnError: false, transaction: false } });
      expect(result.outcomes.map((o) => o.status)).toEqual(['ok', 'ok', 'error', 'ok']);
      expect(result.summary.phase).toBe('failed');
      expect(await names()).toEqual(['a', 'c']);
    });

    it('binds :name parameters as text', async () => {
      await runScript({ adapter, statements: statementsOf(SCRIPT), options: { stopOnError: true, transaction: false } });
      const bound = bindParameters(`SELECT name FROM ${TABLE} WHERE id = :id OR name = :name OR name = :id`, adapter.dialect, { id: '1', name: 'TWO' });
      const result = await adapter.query(bound.sql, bound.params, opts);
      expect(result.rows.map((r) => r[0]).sort()).toEqual(['TWO', 'one; with semicolon']);
      const isNull = bindParameters('SELECT CAST(:v AS TEXT) IS NULL', adapter.dialect, { v: null });
      expect((await adapter.query(isNull.sql, isNull.params, opts)).rows[0][0]).toBeTruthy();
    });

    if (c.transactions) {
      it('rolls the whole script back when a statement fails in a transaction', async () => {
        await adapter.query(`CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`, [], opts);
        const script = `INSERT INTO ${TABLE} VALUES (1, 'a');
          INSERT INTO ${TABLE} VALUES (2, NULL);
          INSERT INTO ${TABLE} VALUES (3, 'c');`;
        const result = await runScript({ adapter, statements: statementsOf(script), options: { stopOnError: false, transaction: true } });
        expect(result.outcomes.map((o) => o.status)).toEqual(['ok', 'error', 'skipped']);
        expect(result.summary).toMatchObject({ phase: 'failed', committed: false });
        expect(await names()).toEqual([]);
      });

      it('commits a successful transaction', async () => {
        await adapter.query(`CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`, [], opts);
        const script = `INSERT INTO ${TABLE} VALUES (1, 'a'); INSERT INTO ${TABLE} VALUES (2, 'b');`;
        const result = await runScript({ adapter, statements: statementsOf(script), options: { stopOnError: true, transaction: true } });
        expect(result.summary).toMatchObject({ phase: 'done', committed: true });
        expect(await names()).toEqual(['a', 'b']);
      });

      it('stops a long statement and rolls back', async () => {
        await adapter.query(`CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`, [], opts);
        const abort = new AbortController();
        const script = `INSERT INTO ${TABLE} VALUES (1, 'a'); SELECT pg_sleep(30); INSERT INTO ${TABLE} VALUES (2, 'b');`;
        const running = runScript({
          adapter,
          statements: statementsOf(script),
          options: { stopOnError: true, transaction: true },
          signal: abort.signal,
          onStart: (index) => {
            if (index === 1) setTimeout(() => abort.abort(), 200);
          },
        });
        const result = await running;
        expect(result.outcomes.map((o) => o.status)).toEqual(['ok', 'error', 'skipped']);
        expect(result.summary).toMatchObject({ phase: 'stopped', committed: false });
        expect(await names()).toEqual([]);
      }, 15_000);
    }
  });
}
