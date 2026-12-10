/**
 * Imports a CSV and an .xlsx file into real PostgreSQL, MySQL and SQLite tables.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { autoMatch } from '../../src/features/import/mapping';
import { runImport } from '../../src/features/import/runImport';
import { defaultParseOptions, loadSourceFile } from '../../src/features/import/sourceFile';
import { DEFAULT_IMPORT_OPTIONS, type ImportOptions } from '../../src/shared/importProtocol';
import { MY, PG } from './targets';

const opts = { maxRows: 1000 };
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const dir = mkdtempSync(join(tmpdir(), 'ds-import-it-'));
const TABLE = 'ds_import_people';

const CSV = 'ID,Name,Active,Born,Score,Note\r\n1,"Lee, Ann",yes,1990-05-06,10.5,\r\n2,Bob,0,,7,"says ""hi"""\r\n3,Cy,true,2001-12-31,,=SUM(A1)\r\n';
const CSV_FILE = join(dir, 'people.csv');
const XLSX_FILE = join(dir, 'people.xlsx');
const BAD_FILE = join(dir, 'bad.csv');

beforeAll(async () => {
  writeFileSync(CSV_FILE, CSV);
  writeFileSync(BAD_FILE, 'id,name\n10,ok\n11,\n12,fine\n10,dup\n');
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Data');
  sheet.addRow(['id', 'name', 'active', 'born', 'score', 'note']);
  sheet.addRow([4, 'Di', true, new Date(Date.UTC(1985, 0, 2)), 3.25, null]);
  sheet.addRow([5, { richText: [{ text: 'E' }, { text: 'va' }] }, false, null, 100, 'x']);
  writeFileSync(XLSX_FILE, new Uint8Array(await wb.xlsx.writeBuffer()));
});

const sqliteFile = join(dir, 'i.db');
writeFileSync(sqliteFile, '');

const cases: { name: string; create: () => DatabaseAdapter; schema: string; ddl: string }[] = [
  {
    name: 'PostgreSQL',
    create: () => new PostgresAdapter(PG),
    schema: 'public',
    ddl: `CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name VARCHAR(50) NOT NULL, active BOOLEAN, born DATE, score NUMERIC(8,2), note TEXT, created TEXT DEFAULT 'auto')`,
  },
  {
    name: 'MySQL',
    create: () => new MysqlAdapter(MY),
    schema: 'ds_test',
    ddl: `CREATE TABLE ${TABLE} (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL, active TINYINT(1), born DATE, score DECIMAL(8,2), note TEXT, created VARCHAR(10) DEFAULT 'auto')`,
  },
  {
    name: 'SQLite',
    create: () => new SqliteAdapter({ filePath: sqliteFile, wasmPath }),
    schema: 'main',
    ddl: `CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active BOOLEAN, born DATE, score NUMERIC, note TEXT, created TEXT DEFAULT 'auto')`,
  },
];

for (const c of cases) {
  describe(`${c.name} import`, () => {
    const adapter = c.create();
    const table = { schema: c.schema, name: TABLE };
    const hooks = { signal: new AbortController().signal, onProgress: () => undefined };

    beforeAll(async () => {
      await adapter.connect();
    });

    beforeEach(async () => {
      await adapter.query(`DROP TABLE IF EXISTS ${TABLE}`, [], opts);
      await adapter.query(c.ddl, [], opts);
    });

    afterAll(async () => {
      await adapter.query(`DROP TABLE IF EXISTS ${TABLE}`, [], opts).catch(() => undefined);
      await adapter.close();
    });

    async function importFile(path: string, options: Partial<ImportOptions> = {}) {
      const source = await loadSourceFile(path);
      const parsed = source.parse(defaultParseOptions(source.format));
      const tableColumns = await adapter.listColumns(table);
      const mapping = autoMatch(parsed.columns, tableColumns);
      return runImport(adapter, { dialect: adapter.dialect, table, tableColumns, mapping, options: { ...DEFAULT_IMPORT_OPTIONS, batchSize: 2, ...options }, rows: parsed.rows }, hooks);
    }

    const rows = async () =>
      (await adapter.query(`SELECT id, name, active, born, score, note, created FROM ${TABLE} ORDER BY id`, [], opts)).rows.map((r) =>
        r.map((v) => (typeof v === 'number' || typeof v === 'boolean' ? String(Number(v)) : v === null ? null : String(v).slice(0, 10))),
      );

    it('imports a CSV file', async () => {
      const summary = await importFile(CSV_FILE);
      expect(summary).toMatchObject({ status: 'completed', inserted: 3, skipped: 0, errors: [] });
      const result = await rows();
      expect(result.map((r) => [r[0], r[1], r[2], r[3], r[6]])).toEqual([
        ['1', 'Lee, Ann', '1', '1990-05-06', 'auto'],
        ['2', 'Bob', '0', null, 'auto'],
        ['3', 'Cy', '1', '2001-12-31', 'auto'],
      ]);
      expect(Number(result[0][4])).toBe(10.5);
      expect(result[1][5]).toBe('says "hi"');
      expect(result[2][5]).toBe('=SUM(A1)');
    });

    it('imports an xlsx file, replacing existing rows', async () => {
      await adapter.query(`INSERT INTO ${TABLE} (id, name) VALUES (99, 'old')`, [], opts);
      const summary = await importFile(XLSX_FILE, { mode: 'replace' });
      expect(summary).toMatchObject({ status: 'completed', inserted: 2 });
      const result = await rows();
      expect(result.map((r) => [r[0], r[1], r[2], r[3], r[5]])).toEqual([
        ['4', 'Di', '1', '1985-01-02', null],
        ['5', 'Eva', '0', null, 'x'],
      ]);
      expect(Number(result[0][4])).toBe(3.25);
    });

    it('stops on the first bad row and keeps nothing', async () => {
      const summary = await importFile(BAD_FILE);
      expect(summary.status).toBe('failed');
      expect(summary.errors.map((e) => e.row)).toEqual([2]);
      expect(await rows()).toEqual([]);
    });

    it('skips bad rows when asked', async () => {
      const summary = await importFile(BAD_FILE, { onError: 'skip' });
      expect(summary).toMatchObject({ status: 'completed', inserted: 2, skipped: 2 });
      expect(summary.errors.map((e) => e.row)).toEqual([2, 4]);
      expect((await rows()).map((r) => r[0])).toEqual(['10', '12']);
    });

    it('keeps batches committed before a failure when committing per batch', async () => {
      const summary = await importFile(BAD_FILE, { commitPerBatch: true, batchSize: 1 });
      expect(summary).toMatchObject({ status: 'failed', inserted: 1 });
      expect((await rows()).map((r) => r[0])).toEqual(['10']);
    });

    it('cancels before writing anything', async () => {
      const controller = new AbortController();
      controller.abort();
      const source = await loadSourceFile(CSV_FILE);
      const parsed = source.parse(defaultParseOptions('csv'));
      const tableColumns = await adapter.listColumns(table);
      const job = { dialect: adapter.dialect, table, tableColumns, mapping: autoMatch(parsed.columns, tableColumns), options: DEFAULT_IMPORT_OPTIONS, rows: parsed.rows };
      const summary = await runImport(adapter, job, { signal: controller.signal, onProgress: () => undefined });
      expect(summary.status).toBe('cancelled');
      expect(await rows()).toEqual([]);
    });
  });
}
