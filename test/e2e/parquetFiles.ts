/**
 * Parquet and DuckDB files opened from the Explorer. Without the engine in DATASTUDIO_DUCKDB_ENGINE only
 * the first test runs: it checks that clicking a file never downloads one.
 */
import * as assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { DataStudioApi } from '../../src/extension';
import { canonicalPath } from '../../src/features/openedFiles/paths';
import type { FileOverviewStatus } from '../../src/features/openedFiles/fileOverview';
import type { FileOverviewState } from '../../src/shared/fileOverviewProtocol';

/** city VARCHAR, amount INTEGER: ('Pune', 10), ('Oslo', 32). Made with DuckDB, for when there is no engine. */
const TINY_PARQUET =
  'UEFSMRUAFSAVJCwVBBUAFQYVBgAAEDwEAAAAUHVuZQQAAABPc2xvFQAVEBUULBUEFQAVBhUGAAAIHAoAAAAgAAAAFQIZPDUAGA1kdWNrZGJfc2NoZW1hFQQAFQwlABgEY2l0eSUAABUC' +
  'JQAYBmFtb3VudCUiABYEGRwZLCYAHBUMGRUAGRgEY2l0eRUCFgQWQhZGJgg8GARQdW5lGARPc2xvFgAoBFB1bmUYBE9zbG8REQAZHBUAFQAVAgAAACYAHBUCGRUAGRgGYW1vdW50FQIW' +
  'BBYyFjYmTjwYBCAAAAAYBAoAAAAWACgEIAAAABgECgAAABERABkcFQAVABUCAAAAFnQWBCYIFnwAKChEdWNrREIgdmVyc2lvbiB2Mi4wLjEgKGJ1aWxkIDhkNzgxMTRlOTApGSwcAAAc' +
  'AAAA/AAAAFBBUjE=';

const ENGINE_VARIABLE = 'DATASTUDIO_DUCKDB_ENGINE';

export function defineParquetTests(api: () => Promise<DataStudioApi>): void {
  suite('Parquet and DuckDB files from the Explorer', function () {
    this.timeout(60_000);
    const dir = mkdtempSync(join(tmpdir(), 'ds-e2e-parquet-'));
    const sales = join(dir, 'city sales.parquet');
    writeFileSync(sales, Buffer.from(TINY_PARQUET, 'base64'));
    const engine = process.env[ENGINE_VARIABLE];

    const needsEngine = (context: Mocha.Context): void => {
      if (!engine) context.skip();
    };
    const open = (path: string): Thenable<unknown> => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path));

    async function waitFor<T>(what: string, find: () => Promise<T | undefined> | T | undefined): Promise<T> {
      const until = Date.now() + 20_000;
      for (;;) {
        const found = await find();
        if (found !== undefined) return found;
        if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    /** The page of the file once its state passes `ready`. */
    async function pageOf(path: string, ready: (state: FileOverviewState) => boolean, what: string): Promise<FileOverviewStatus> {
      const { duckdbFiles, sqliteFiles } = await api();
      const target = canonicalPath(path);
      return waitFor(`${what}: ${path}`, () =>
        [...duckdbFiles.overviews(), ...sqliteFiles.overviews()].find((o) => canonicalPath(o.path) === target && ready(o.state)),
      );
    }
    const complete = (state: FileOverviewState): boolean => state.phase === 'parquet' && state.preview.status === 'done' && state.stats.status === 'done';

    async function connectionsIn(folder: string): Promise<string[]> {
      const { store } = await api();
      return store.list().filter((c) => c.dialect === 'duckdb' && canonicalPath(c.filePath).startsWith(canonicalPath(folder))).map((c) => c.id);
    }

    async function closeAll(): Promise<void> {
      const { store, manager } = await api();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      for (const id of await connectionsIn(dir)) {
        await manager.disconnect(id);
        await store.remove(id);
      }
    }
    suiteTeardown(closeAll);

    test('explains that DuckDB is missing, and downloads nothing', async () => {
      const storage = join(process.env.DATASTUDIO_E2E_USER_DATA ?? '', 'User', 'globalStorage', 'kevalgangani.data-studio', 'duckdb');
      delete process.env[ENGINE_VARIABLE];
      try {
        await open(sales);
        const page = await pageOf(sales, (s) => s.phase === 'engineMissing', 'the offer to download DuckDB');
        assert.ok(page.state.phase === 'engineMissing' && !page.state.busy && page.state.offer.source === 'registry.npmjs.org');
        assert.deepEqual(await connectionsIn(dir), [], 'no connection yet');

        // VS Code answers no to every question in tests; the page must then offer another try.
        await page.send({ type: 'installEngine' });
        const after = await pageOf(sales, (s) => s.phase === 'engineMissing' && !s.busy && s.notice !== undefined, 'the page after a refusal');
        assert.equal(after.phase, 'engineMissing');
        assert.equal(existsSync(storage), false, 'nothing was downloaded');
      } finally {
        if (engine) process.env[ENGINE_VARIABLE] = engine;
      }
      if (!engine) return;
      const page = await pageOf(sales, (s) => s.phase === 'engineMissing', 'the same page');
      await page.send({ type: 'refresh' });
      await pageOf(sales, complete, 'the file, once DuckDB is there');
    });

    test('opens a Parquet file on one connection, however often, and queries it', async function () {
      needsEngine(this);
      const { store, history } = await api();
      await closeAll();
      await open(sales);
      const first = await pageOf(sales, complete, 'the Parquet page');
      assert.ok(first.state.phase === 'parquet');
      assert.deepEqual([first.state.summary.rows, first.state.columns.map((c) => c.name)], [2, ['city', 'amount']]);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await open(sales);
      const second = await pageOf(sales, complete, 'the Parquet page again');
      assert.equal(second.connectionId, first.connectionId);
      assert.deepEqual(await connectionsIn(dir), [first.connectionId]);
      assert.equal(store.get(first.connectionId ?? '')?.folder, 'Opened files');

      await second.send({ type: 'newQuery' });
      const editor = await waitFor('the SQL editor', () => vscode.window.visibleTextEditors.find((e) => e.document.getText().includes('city_sales')));
      await vscode.window.showTextDocument(editor.document);
      await vscode.commands.executeCommand('dataStudio.runQuery');
      const entry = history.list().find((h) => h.connectionId === first.connectionId);
      assert.ok(entry && !entry.error && entry.rows === 2, `the query ran: ${JSON.stringify(entry)}`);

      const out = join(dir, 'result.parquet');
      await vscode.window.showTextDocument(editor.document);
      await vscode.commands.executeCommand('dataStudio.runQueryToFile', { path: out });
      assert.ok(existsSync(out), 'the result was written as Parquet');
      const before = readdirSync(dir).sort();
      await vscode.window.showTextDocument(editor.document);
      await vscode.commands.executeCommand('dataStudio.runQueryToFile', { path: sales, format: 'csv' });
      assert.deepEqual(readdirSync(dir).sort(), before);
      const { manager } = await api();
      const again = await (await manager.adapter(first.connectionId ?? '')).query('select count(*) from city_sales', [], { maxRows: 1 });
      assert.deepEqual(again.rows, [[2]], 'the file being queried was not replaced');
    });

    test('opens DuckDB databases, also from the SQLite editor', async function () {
      needsEngine(this);
      const { manager } = await api();
      const [id] = await connectionsIn(dir);
      const path = join(dir, 'shop.duckdb');
      const named = join(dir, 'shop.db');
      const adapter = await manager.adapter(id);
      for (const [file, name] of [[path, 'a'], [named, 'b']]) {
        await adapter.query(`ATTACH '${file}' AS ${name}; CREATE TABLE ${name}.orders AS SELECT 1 AS id; CREATE VIEW ${name}.v AS SELECT 1 AS x; DETACH ${name}`, [], { maxRows: 1 });
      }
      await open(path);
      const page = await pageOf(path, (s) => s.phase === 'ready', 'the database page');
      assert.deepEqual([...page.objects].sort(), ['orders', 'v']);

      await open(named);
      const wrong = await pageOf(named, (s) => s.phase === 'notDatabase', 'the SQLite editor');
      assert.ok(wrong.state.phase === 'notDatabase' && wrong.state.other === 'duckdb');
      await wrong.send({ type: 'openWithOther' });
      const right = await pageOf(named, (s) => s.phase === 'ready', 'the database page of a .db file');
      assert.equal((await api()).store.get(right.connectionId ?? '')?.dialect, 'duckdb');
    });

    test('explains wrong files without leaving a connection', async function () {
      const known = await connectionsIn(dir);
      const text = join(dir, 'notes.parquet');
      writeFileSync(text, 'just some text, not Parquet');
      await open(text);
      const page = await pageOf(text, (s) => s.phase === 'notDatabase', 'the message');
      assert.ok(page.state.phase === 'notDatabase' && /isn't a Parquet file/.test(page.state.message));
      assert.deepEqual(await connectionsIn(dir), known);
    });

    test('queries a CSV file from the Explorer menu and opens it without a connection when clicked', async function () {
      needsEngine(this);
      const csv = join(dir, 'people.csv');
      writeFileSync(csv, 'id,name\n1,Ann\n');
      await vscode.commands.executeCommand('dataStudio.queryWithDuckDB', vscode.Uri.file(csv));
      const editor = await waitFor('the SQL editor', () => vscode.window.visibleTextEditors.find((e) => /FROM "main"\."people"/.test(e.document.getText())));
      const { editors, store } = await api();
      assert.equal(canonicalPath(store.get(editors.get(editor.document) ?? '')?.filePath ?? ''), canonicalPath(csv));
      await open(csv);
      const { csvFiles } = await api();
      await waitFor('the CSV viewer', () => csvFiles.viewers().find((v) => canonicalPath(v.uri.fsPath) === canonicalPath(csv) && v.page?.total === 1));
    });
  });
}
