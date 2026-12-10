import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import { autoMatch } from '../../src/features/import/mapping';
import type { ImportJob } from '../../src/features/import/job';
import { runImport } from '../../src/features/import/runImport';
import { DEFAULT_IMPORT_OPTIONS, type ImportOptions, type RawValue } from '../../src/shared/importProtocol';

const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const table = { schema: 'main', name: 'ds_import_people' };
const opts = { maxRows: 1000 };

describe('SQLite import', () => {
  let adapter: SqliteAdapter;

  beforeEach(async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ds-import-')), 'i.db');
    writeFileSync(file, '');
    adapter = new SqliteAdapter({ filePath: file, wasmPath });
    await adapter.connect();
    await adapter.query('CREATE TABLE ds_import_people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active BOOLEAN, note TEXT DEFAULT \'n/a\')', [], opts);
    await adapter.query("INSERT INTO ds_import_people VALUES (100, 'old', 0, NULL)", [], opts);
  });

  afterEach(() => adapter.close());

  async function job(rows: RawValue[][], options: Partial<ImportOptions> = {}): Promise<ImportJob> {
    const tableColumns = await adapter.listColumns(table);
    return { dialect: 'sqlite', table, tableColumns, mapping: autoMatch(['id', 'name', 'active'], tableColumns), options: { ...DEFAULT_IMPORT_OPTIONS, batchSize: 2, ...options }, rows };
  }
  const names = async () => (await adapter.query('SELECT id, name, active, note FROM ds_import_people ORDER BY id', [], opts)).rows;
  const hooks = (signal = new AbortController().signal) => ({ signal, onProgress: () => undefined });

  it('imports all rows in one transaction, with defaults for skipped columns', async () => {
    const summary = await runImport(adapter, await job([['1', 'Ann', 'yes'], ['2', 'Bob', ''], ['3', 'Cy', 'false']]), hooks());
    expect(summary).toMatchObject({ status: 'completed', inserted: 3, skipped: 0 });
    expect(await names()).toEqual([[1, 'Ann', 1, 'n/a'], [2, 'Bob', null, 'n/a'], [3, 'Cy', 0, 'n/a'], [100, 'old', 0, null]]);
  });

  it('stops at the first bad row, names it, and saves nothing', async () => {
    const summary = await runImport(adapter, await job([['1', 'Ann', '1'], ['2', 'Bob', '1'], ['3', null, '1'], ['4', 'Di', '1']]), hooks());
    expect(summary.status).toBe('failed');
    expect(summary.inserted).toBe(0);
    expect(summary.errors).toEqual([{ row: 3, message: expect.stringMatching(/NOT NULL/) }]);
    expect(await names()).toEqual([[100, 'old', 0, null]]);
  });

  it('skips bad rows, including duplicates inside the file', async () => {
    const rows = [['1', 'Ann', '1'], ['1', 'dup', '1'], ['2', '', '1'], ['3', 'Cy', '1'], ['100', 'clash', '1'], ['4', 'Di', '1']];
    const summary = await runImport(adapter, await job(rows, { onError: 'skip' }), hooks());
    expect(summary).toMatchObject({ status: 'completed', inserted: 3, skipped: 3 });
    expect(summary.errors.map((e) => e.row)).toEqual([2, 3, 5]);
    expect((await names()).map((r) => r[0])).toEqual([1, 3, 4, 100]);
  });

  it('replaces existing rows in the same transaction', async () => {
    const summary = await runImport(adapter, await job([['5', 'New', '1']], { mode: 'replace' }), hooks());
    expect(summary).toMatchObject({ status: 'completed', inserted: 1, deleted: 1 });
    expect((await names()).map((r) => r[0])).toEqual([5]);
    const failed = await runImport(adapter, await job([['6', null, '1']], { mode: 'replace' }), hooks());
    expect(failed.status).toBe('failed');
    expect((await names()).map((r) => r[0])).toEqual([5]);
  });

  it('keeps committed batches when committing per batch, and honours cancel', async () => {
    const failed = await runImport(adapter, await job([['1', 'A', '1'], ['2', 'B', '1'], ['3', null, '1']], { commitPerBatch: true }), hooks());
    expect(failed).toMatchObject({ status: 'failed', inserted: 2 });
    expect(failed.message).toMatch(/kept/);
    const controller = new AbortController();
    controller.abort();
    const cancelled = await runImport(adapter, await job([['7', 'G', '1']]), hooks(controller.signal));
    expect(cancelled.status).toBe('cancelled');
    expect((await names()).map((r) => r[0])).toEqual([1, 2, 100]);
  });
});
