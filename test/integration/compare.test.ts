/**
 * Compare Data against real databases: compare two tables, run the generated sync script,
 * and compare again to zero differences. Start the containers first:
 *   docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { createDuckDbFile } from '../../src/adapters/duckdb/instances';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { buildPlan, defaultCompareColumns, defaultKeyColumns } from '../../src/features/compare/plan';
import { runCompare, type CompareOutcome } from '../../src/features/compare/run';
import { buildSyncScript } from '../../src/features/compare/syncScript';
import type { Dialect, TableRef } from '../../src/shared/types';
import { splitStatements } from '../../src/sql/splitStatements';
import { duckDbSandbox } from '../helpers/duckdbFiles';
import { MY, PG } from './targets';

const opts = { maxRows: 1000 };
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const SRC = 'ds_compare_src';
const TGT = 'ds_compare_tgt';

function sqliteFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'ds-compare-')), 'c.db');
  writeFileSync(file, '');
  return file;
}

const duckDbDir = duckDbSandbox();
const duckDbFile = join(duckDbDir, 'compare.duckdb');
await createDuckDbFile(duckDbFile);
afterAll(() => rmSync(duckDbDir, { recursive: true, force: true }));

interface Case {
  readonly name: string;
  readonly create: () => DatabaseAdapter;
  readonly schema: string;
  readonly ddl: (table: string) => string;
}

const ddl = (bool: string, num: string) => (table: string) =>
  `CREATE TABLE ${table} (region VARCHAR(20) NOT NULL, id INTEGER NOT NULL, name VARCHAR(100), qty ${num}, flag ${bool}, PRIMARY KEY (region, id))`;

const cases: Case[] = [
  { name: 'PostgreSQL', create: () => new PostgresAdapter(PG), schema: 'public', ddl: ddl('BOOLEAN', 'NUMERIC(10,2)') },
  { name: 'MySQL', create: () => new MysqlAdapter(MY), schema: 'ds_test', ddl: ddl('BOOLEAN', 'DECIMAL(10,2)') },
  { name: 'SQLite', create: () => new SqliteAdapter({ filePath: sqliteFile(), wasmPath }), schema: 'main', ddl: ddl('BOOLEAN', 'NUMERIC') },
  { name: 'DuckDB', create: () => new DuckDbAdapter({ filePath: duckDbFile }), schema: 'main', ddl: ddl('BOOLEAN', 'DECIMAL(10,2)') },
];

/** Keys chosen so locale order and code point order disagree ("B" < "a" < "é"). */
const SOURCE_ROWS = [
  "('B', 1, 'same', 1.50, TRUE)",
  "('a', 1, 'changed name', 2.00, FALSE)",
  "('a', 2, 'only in source', NULL, NULL)",
  "('a', 10, 'qty differs', 3.25, TRUE)",
  "('é', 1, 'back\\\\slash '' quote', 4.00, TRUE)",
  "('é', 2, 'emoji 😀; DROP', 5.00, FALSE)",
  "('z', 1, NULL, NULL, NULL)",
];
const TARGET_ROWS = [
  "('B', 1, 'same', 1.5, TRUE)",
  "('a', 1, 'old name', 2.00, FALSE)",
  "('a', 3, 'only in target', 9.00, TRUE)",
  "('a', 10, 'qty differs', 3.20, TRUE)",
  "('é', 1, 'back\\\\slash '' quote', 4.00, TRUE)",
  "('z', 1, 'was null', NULL, FALSE)",
];

/** MySQL reads backslash escapes in string literals; the others keep backslashes as written. */
function rowsFor(dialect: Dialect, rows: readonly string[]): string {
  return (dialect === 'mysql' ? rows : rows.map((r) => r.replaceAll('\\\\', '\\'))).join(', ');
}

for (const c of cases) {
  describe(`${c.name} compare`, () => {
    const adapter = c.create();
    const source: TableRef = { schema: c.schema, name: SRC };
    const target: TableRef = { schema: c.schema, name: TGT };

    const compare = async (pageSize: number, maxRows = 200_000): Promise<CompareOutcome> => {
      const sourceColumns = await adapter.listColumns(source);
      const targetColumns = await adapter.listColumns(target);
      const keys = defaultKeyColumns(sourceColumns, targetColumns);
      const plan = buildPlan(sourceColumns, targetColumns, { keyColumns: keys, columns: defaultCompareColumns(sourceColumns, targetColumns, keys) });
      return runCompare({ adapter, table: source }, { adapter, table: target }, plan, { maxRows, pageSize });
    };

    beforeAll(async () => {
      await adapter.connect();
      for (const table of [SRC, TGT]) {
        await adapter.query(`DROP TABLE IF EXISTS ${table}`, [], opts);
        await adapter.query(c.ddl(table), [], opts);
      }
      await adapter.query(`INSERT INTO ${SRC} VALUES ${rowsFor(adapter.dialect, SOURCE_ROWS)}`, [], opts);
      await adapter.query(`INSERT INTO ${TGT} VALUES ${rowsFor(adapter.dialect, TARGET_ROWS)}`, [], opts);
    });

    afterAll(async () => {
      for (const table of [SRC, TGT]) {
        await adapter.query(`DROP TABLE IF EXISTS ${table}`, [], opts).catch(() => undefined);
      }
      await adapter.close();
    });

    it('classifies rows across several keyset pages', async () => {
      const result = await compare(2);
      expect(result.sourceRows).toBe(7);
      expect(result.targetRows).toBe(6);
      expect(result.added.map((r) => r.slice(0, 2).map(String))).toEqual([['a', '2'], ['é', '2']]);
      expect(result.removed.map((r) => r.slice(0, 2).map(String))).toEqual([['a', '3']]);
      expect(result.changed.map((r) => r.source.slice(0, 2).map(String))).toEqual([['a', '1'], ['a', '10'], ['z', '1']]);
      // name; qty; then name and flag (NULL vs values).
      expect(result.changed.map((r) => r.changed)).toEqual([[0], [1], [0, 2]]);
      expect(result.same).toBe(2);
      expect(result.truncated).toBe(false);
    });

    it('gives the same answer whatever the page size', async () => {
      const small = await compare(1);
      const large = await compare(5000);
      expect(small.changed.length).toBe(large.changed.length);
      expect(small.added).toEqual(large.added);
      expect(small.removed).toEqual(large.removed);
    });

    it('stops at the row limit and says so', async () => {
      const result = await compare(2, 3);
      expect(result.truncated).toBe(true);
      expect(result.sourceRows).toBe(3);
      expect(result.targetRows).toBeLessThanOrEqual(3);
    });

    it('syncs the target with the generated script', async () => {
      const before = await compare(3);
      const columns = await adapter.listColumns(source);
      const keys = defaultKeyColumns(columns, columns);
      const plan = buildPlan(columns, await adapter.listColumns(target), { keyColumns: keys, columns: defaultCompareColumns(columns, columns, keys) });
      const script = buildSyncScript({ dialect: adapter.dialect, target, plan, diff: before, sourceLabel: 'src', targetLabel: 'tgt' });
      const statements = splitStatements(script, adapter.dialect === 'mysql');
      expect(statements).toHaveLength(1 + 3 + 1);
      for (const statement of statements) {
        await adapter.query(statement.text, [], opts);
      }
      const after = await compare(3);
      expect(after.added).toHaveLength(0);
      expect(after.removed).toHaveLength(0);
      expect(after.changed).toHaveLength(0);
      expect(after.same).toBe(7);
      const tricky = await adapter.query(`SELECT name FROM ${TGT} WHERE id = 1 AND name LIKE 'back%'`, [], opts);
      expect(tricky.rows[0][0]).toBe("back\\slash ' quote");
      const emoji = await adapter.query(`SELECT name FROM ${TGT} WHERE id = 2 AND name LIKE 'emoji%'`, [], opts);
      expect(emoji.rows[0][0]).toBe('emoji 😀; DROP');
    });
  });
}

describe('PostgreSQL against MySQL (view only)', () => {
  const pg = new PostgresAdapter(PG);
  const my = new MysqlAdapter(MY);
  const name = 'ds_compare_cross';

  beforeAll(async () => {
    await pg.connect();
    await my.connect();
    await pg.query(`DROP TABLE IF EXISTS ${name}`, [], opts);
    await my.query(`DROP TABLE IF EXISTS ${name}`, [], opts);
    await pg.query(`CREATE TABLE ${name} (code VARCHAR(10) PRIMARY KEY, amount NUMERIC(10,2), active BOOLEAN, seen TIMESTAMP)`, [], opts);
    await my.query(`CREATE TABLE ${name} (code VARCHAR(10) PRIMARY KEY, amount DECIMAL(10,2), active TINYINT(1), seen DATETIME)`, [], opts);
    await pg.query(`INSERT INTO ${name} VALUES ('B', 1.5, TRUE, '2024-01-02 03:04:05'), ('a', 2, FALSE, NULL), ('é', 3, TRUE, '2024-05-06 07:08:09')`, [], opts);
    await my.query(`INSERT INTO ${name} VALUES ('B', 1.50, 1, '2024-01-02 03:04:05'), ('a', 2.01, 0, NULL), ('ü', 3, 1, NULL)`, [], opts);
  });

  afterAll(async () => {
    await pg.query(`DROP TABLE IF EXISTS ${name}`, [], opts).catch(() => undefined);
    await my.query(`DROP TABLE IF EXISTS ${name}`, [], opts).catch(() => undefined);
    await pg.close();
    await my.close();
  });

  it('normalizes values and orders text keys the same way on both', async () => {
    const source = { schema: 'public', name };
    const target = { schema: 'ds_test', name };
    const sourceColumns = await pg.listColumns(source);
    const targetColumns = await my.listColumns(target);
    const plan = buildPlan(sourceColumns, targetColumns, { keyColumns: ['code'], columns: ['amount', 'active', 'seen'] });
    const result = await runCompare({ adapter: pg, table: source }, { adapter: my, table: target }, plan, { maxRows: 1000, pageSize: 1 });
    expect(result.same).toBe(1);
    expect(result.changed.map((r) => [r.source[0], r.changed])).toEqual([['a', [0]]]);
    expect(result.added.map((r) => r[0])).toEqual(['é']);
    expect(result.removed.map((r) => r[0])).toEqual(['ü']);
  });
});
