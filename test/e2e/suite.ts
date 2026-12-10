/**
 * End-to-end checks that run inside a real VS Code window (see runTest.mjs).
 * They drive the registered commands and providers against a temporary SQLite file.
 */
import * as assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Mocha from 'mocha';
import * as vscode from 'vscode';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DataStudioApi } from '../../src/extension';

const EXTENSION_ID = 'internal.data-studio';

async function api(): Promise<DataStudioApi> {
  const extension = vscode.extensions.getExtension<DataStudioApi>(EXTENSION_ID);
  assert.ok(extension, 'extension is installed');
  return extension.activate();
}

function defineTests(): void {
  const dir = mkdtempSync(join(tmpdir(), 'ds-e2e-db-'));
  const filePath = join(dir, 'app.db');
  writeFileSync(filePath, '');
  const connectionId = 'e2e-sqlite';

  suite('Data Studio in VS Code', function () {
    this.timeout(60_000);

    test('registers its commands', async () => {
      await api();
      const commands = await vscode.commands.getCommands(true);
      for (const id of ['dataStudio.addConnection', 'dataStudio.runQuery', 'dataStudio.openTable', 'dataStudio.newQuery']) {
        assert.ok(commands.includes(id), `${id} is registered`);
      }
    });

    test('runs a SQL file against a SQLite connection and saves to disk', async () => {
      const { store, editors, manager } = await api();
      await store.save(
        { id: connectionId, name: 'E2E', dialect: 'sqlite', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath, ssh: null },
        { password: '', sshSecret: '' },
      );
      const document = await vscode.workspace.openTextDocument({
        language: 'sql',
        content: "create table people (id integer primary key, name text);\ninsert into people values (1, 'Ann');\nselect * from people;",
      });
      await editors.set(document, connectionId);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('dataStudio.runQuery');
      assert.ok(manager.isConnected(connectionId), 'connected on first run');

      const check = new SqliteAdapter({ filePath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await check.connect();
      const result = await check.query('select id, name from people', [], { maxRows: 10 });
      await check.close();
      assert.deepEqual(result.rows, [[1, 'Ann']]);
    });

    test('offers table and column completions from the connection', async () => {
      const { editors } = await api();
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select  from people' });
      await editors.set(document, connectionId);
      const tables = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider',
        document.uri,
        new vscode.Position(0, document.getText().length),
      );
      assert.ok(tables.items.some((i) => i.label === 'people'), 'suggests the people table');

      const columns = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider',
        document.uri,
        new vscode.Position(0, 'select '.length),
      );
      assert.ok(columns.items.some((i) => i.label === 'name'), 'suggests the name column');
    });

    test('adds Run code lenses to each statement', async () => {
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select 1;\nselect 2;' });
      const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri);
      assert.equal(lenses.length, 2);
    });

    test('opens a table without errors', async () => {
      await vscode.commands.executeCommand('dataStudio.openTable', {
        type: 'table',
        connectionId,
        table: { schema: 'main', name: 'people' },
        kind: 'table',
      });
      const findTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label === 'people');
      // Webview tabs register asynchronously; wait briefly for it.
      for (let i = 0; i < 50 && !findTab(); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(findTab(), 'table tab is open');
    });

    test('removes the connection and its secrets', async () => {
      const { store, manager } = await api();
      await manager.disconnect(connectionId);
      await store.remove(connectionId);
      assert.equal(store.get(connectionId), undefined);
    });
  });
}

export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true });
  mocha.suite.emit('pre-require', globalThis, 'suite.js', mocha);
  defineTests();
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} e2e test(s) failed`)) : resolve()));
  });
}
