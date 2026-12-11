/**
 * Server messages, error detail and Run Query to File against all three databases.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { QueryCancelledError } from '../../src/adapters/queryControl';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { writeQueryToFile } from '../../src/features/runToFile/writeToFile';
import { errorDetailOf } from '../../src/query/errorDetail';
import type { ServerMessage } from '../../src/shared/types';
import { MY, PG } from './targets';

const dir = mkdtempSync(join(tmpdir(), 'ds-to-file-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Far more rows than the 10,000 maxQueryRows default. */
const ROWS = 25_000;

describe('PostgreSQL messages and errors', () => {
  const pg = new PostgresAdapter(PG);
  beforeAll(() => pg.connect());
  afterAll(() => pg.close());

  it('collects RAISE NOTICE / WARNING / INFO per statement', async () => {
    const messages: ServerMessage[] = [];
    await pg.query(
      `DO $$ BEGIN RAISE NOTICE 'hello %', 42; RAISE WARNING 'careful' USING HINT = 'look', DETAIL = 'more'; RAISE INFO 'fyi'; END $$`,
      [],
      { maxRows: 10, onMessage: (m) => messages.push(m) },
    );
    expect(messages.map((m) => [m.severity, m.message])).toEqual([
      ['NOTICE', 'hello 42'],
      ['WARNING', 'careful'],
      ['INFO', 'fyi'],
    ]);
    expect(messages[1]).toMatchObject({ code: '01000', hint: 'look', detail: 'more' });
    expect(messages[0].at).toBeGreaterThan(0);
    // Notices of a later statement do not reach an earlier listener.
    await pg.query(`DO $$ BEGIN RAISE NOTICE 'other'; END $$`, [], { maxRows: 10 });
    expect(messages).toHaveLength(3);
  });

  it('reports SQLSTATE, position, detail and constraint', async () => {
    const syntax = await pg.query('SELECT 1 FROM nope_missing_table', [], { maxRows: 10 }).catch((e: unknown) => e);
    expect(errorDetailOf(syntax)).toMatchObject({ severity: 'ERROR', sqlState: '42P01', position: 15 });

    await pg.query('DROP TABLE IF EXISTS ds_msg_unique', [], { maxRows: 1 });
    await pg.query('CREATE TABLE ds_msg_unique (id int CONSTRAINT ds_msg_unique_pk PRIMARY KEY)', [], { maxRows: 1 });
    await pg.query('INSERT INTO ds_msg_unique VALUES (1)', [], { maxRows: 1 });
    const duplicate = await pg.query('INSERT INTO ds_msg_unique VALUES (1)', [], { maxRows: 1 }).catch((e: unknown) => e);
    expect(errorDetailOf(duplicate)).toMatchObject({
      sqlState: '23505',
      detail: 'Key (id)=(1) already exists.',
      schema: 'public',
      table: 'ds_msg_unique',
      constraint: 'ds_msg_unique_pk',
    });
    const hinted = await pg.query(`DO $$ BEGIN RAISE EXCEPTION 'nope' USING HINT = 'try again'; END $$`, [], { maxRows: 1 }).catch((e: unknown) => e);
    expect(errorDetailOf(hinted)).toMatchObject({ message: 'nope', hint: 'try again', sqlState: 'P0001' });
    await pg.query('DROP TABLE ds_msg_unique', [], { maxRows: 1 });
  });
});

describe('MySQL warnings and errors', () => {
  const my = new MysqlAdapter(MY);
  beforeAll(() => my.connect());
  afterAll(() => my.close());

  it('reports warnings after statements that produce them', async () => {
    const messages: ServerMessage[] = [];
    await my.query('DROP TABLE IF EXISTS ds_no_such_table_for_warning', [], { maxRows: 10, onMessage: (m) => messages.push(m) });
    expect(messages).toEqual([expect.objectContaining({ severity: 'Note', code: '1051' })]);

    const selectWarnings: ServerMessage[] = [];
    await my.query("SELECT CAST('12abc' AS SIGNED) AS n", [], { maxRows: 10, onMessage: (m) => selectWarnings.push(m) });
    expect(selectWarnings[0]).toMatchObject({ severity: 'Warning', code: '1292' });

    const none: ServerMessage[] = [];
    await my.query('SELECT 1', [], { maxRows: 10, onMessage: (m) => none.push(m) });
    expect(none).toEqual([]);
  });

  it('reports errno and sqlState', async () => {
    const error = await my.query('SELEC 1', [], { maxRows: 10 }).catch((e: unknown) => e);
    expect(errorDetailOf(error)).toMatchObject({ errno: 1064, sqlState: '42000' });
  });
});

interface ExportCase {
  readonly name: string;
  readonly create: () => Promise<DatabaseAdapter>;
  readonly bigQuery: string;
}

const sqliteFile = join(dir, 'export.db');
writeFileSync(sqliteFile, '');

const exportCases: ExportCase[] = [
  { name: 'PostgreSQL', create: async () => new PostgresAdapter(PG), bigQuery: `SELECT g AS id, 'row ' || g AS label FROM generate_series(1, ${ROWS}) AS g ORDER BY g` },
  {
    name: 'MySQL',
    create: async () => new MysqlAdapter(MY),
    bigQuery:
      `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < ${ROWS}) ` +
      "SELECT n AS id, CONCAT('row ', n) AS label FROM s ORDER BY n",
  },
  {
    name: 'SQLite',
    create: async () => new SqliteAdapter({ filePath: sqliteFile, wasmPath: resolve('node_modules/sql.js/dist/sql-wasm.wasm') }),
    bigQuery: `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < ${ROWS}) SELECT n AS id, 'row ' || n AS label FROM s`,
  },
];

for (const c of exportCases) {
  describe(`${c.name} run to file`, () => {
    let adapter: DatabaseAdapter;
    beforeAll(async () => {
      adapter = await c.create();
      await adapter.connect();
      // MySQL's default recursion limit is 1000.
      if (c.name === 'MySQL') await adapter.query(`SET SESSION cte_max_recursion_depth = ${ROWS + 10}`, [], { maxRows: 1 });
    });
    afterAll(() => adapter.close());

    const request = (filePath: string, format: 'csv' | 'jsonl' | 'xlsx', signal = new AbortController().signal) => ({
      sql: c.bigQuery,
      params: [],
      filePath,
      format,
      sheetName: 'Rows',
      signal,
    });

    it('writes every row to CSV, ignoring the row limit', async () => {
      const path = join(dir, `${c.name}.csv`);
      const outcome = await writeQueryToFile(adapter, request(path, 'csv'));
      expect(outcome.rows).toBe(ROWS);
      const lines = readFileSync(path, 'utf8').trimEnd().split('\r\n');
      expect(lines).toHaveLength(ROWS + 1);
      expect(lines[0]).toBe('id,label');
      expect(lines[ROWS]).toBe(`${ROWS},row ${ROWS}`);
      // The connection is still usable.
      expect(String((await adapter.query('SELECT 1 AS x', [], { maxRows: 1 })).rows[0][0])).toBe('1');
    });

    it('writes JSON Lines and XLSX', async () => {
      const jsonl = join(dir, `${c.name}.jsonl`);
      await writeQueryToFile(adapter, request(jsonl, 'jsonl'));
      const lines = readFileSync(jsonl, 'utf8').trimEnd().split('\n');
      expect(lines).toHaveLength(ROWS);
      // MySQL sends BIGINT as text, so compare loosely.
      const first = JSON.parse(lines[0]) as { id: unknown; label: unknown };
      expect([String(first.id), first.label]).toEqual(['1', 'row 1']);

      const xlsx = join(dir, `${c.name}.xlsx`);
      await writeQueryToFile(adapter, request(xlsx, 'xlsx'));
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(xlsx);
      expect(workbook.worksheets[0].rowCount).toBe(ROWS + 1);
    });

    it('stops on cancel and removes the partial file', async () => {
      const path = join(dir, `${c.name}-cancelled.csv`);
      const controller = new AbortController();
      const run = writeQueryToFile(adapter, { ...request(path, 'csv', controller.signal), onProgress: () => controller.abort() });
      await expect(run).rejects.toBeInstanceOf(QueryCancelledError);
      expect(() => readFileSync(path)).toThrow();
      expect(String((await adapter.query('SELECT 2 AS x', [], { maxRows: 1 })).rows[0][0])).toBe('2');
    });
  });
}
