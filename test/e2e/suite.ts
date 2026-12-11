/**
 * End-to-end checks that run inside a real VS Code window (see runTest.mjs).
 * They drive the registered commands and providers against a temporary SQLite file.
 */
import * as assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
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
      for (const id of [
        'dataStudio.addConnection',
        'dataStudio.runQuery',
        'dataStudio.openTable',
        'dataStudio.newQuery',
        'dataStudio.addFavorite',
        'dataStudio.removeFavorite',
        'dataStudio.clearRecentTables',
        'dataStudio.duplicateConnection',
        'dataStudio.copyName',
      ]) {
        assert.ok(commands.includes(id), `${id} is registered`);
      }
    });

    test('runs a SQL file against a SQLite connection and saves to disk', async () => {
      const { store, editors, manager } = await api();
      await store.save(
        { id: connectionId, name: 'E2E', dialect: 'sqlite', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath, ssh: null, environment: 'none', readOnly: false },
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
        scope: { connectionId },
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

    test('shows the database logo on a connection, faded until connected', async () => {
      const { explorer, store, manager } = await api();
      const config = store.get(connectionId);
      assert.ok(config);
      const node = { type: 'connection' as const, config };
      const iconOf = async (): Promise<{ light: vscode.Uri; dark: vscode.Uri }> =>
        (await explorer.getTreeItem(node)).iconPath as { light: vscode.Uri; dark: vscode.Uri };

      await manager.disconnect(connectionId);
      const off = await iconOf();
      assert.match(off.light.fsPath, /media[\\/]db[\\/]sqlite-light-off\.svg$/);
      assert.match(off.dark.fsPath, /sqlite-dark-off\.svg$/);
      assert.ok(existsSync(off.light.fsPath) && existsSync(off.dark.fsPath), 'logo files ship with the extension');

      await manager.adapter(connectionId);
      const on = await iconOf();
      assert.match(on.light.fsPath, /sqlite-light-on\.svg$/);
      assert.ok(existsSync(on.dark.fsPath));
    });

    test('shows tables, indexes and other objects in the tree', async () => {
      const { explorer, store } = await api();
      const check = new SqliteAdapter({ filePath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await check.connect();
      await check.query('CREATE INDEX people_name ON people (name)', [], { maxRows: 1 });
      await check.close();
      await (await api()).manager.disconnect(connectionId);

      const config = store.get(connectionId);
      assert.ok(config);
      const top = await explorer.getChildren({ type: 'connection', config });
      const tablesFolder = top.find((n) => n.type === 'folder' && n.label.startsWith('Tables'));
      assert.ok(tablesFolder && tablesFolder.type === 'folder', 'has a Tables folder');
      assert.equal(tablesFolder.label, 'Tables (1)');
      const [people] = await explorer.getChildren(tablesFolder);
      const folders = await explorer.getChildren(people);
      const labels = folders.map((f) => (f.type === 'folder' ? f.label : ''));
      assert.deepEqual(labels.slice(0, 3), ['Columns (2)', 'Indexes (1)', 'Foreign Keys (0)']);
      const indexes = await explorer.getChildren(folders[1]);
      assert.equal(indexes[0].type === 'leaf' && indexes[0].label, 'people_name');
    });

    test('opens a query editor for a table, bound to its connection', async () => {
      const { editors } = await api();
      await vscode.commands.executeCommand('dataStudio.newQuery', {
        type: 'table',
        scope: { connectionId },
        table: { schema: 'main', name: 'people' },
        kind: 'table',
      });
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor, 'an editor is open');
      assert.equal(editor.document.languageId, 'sql');
      assert.match(editor.document.getText(), /SELECT \*\s+FROM "people"\s+LIMIT 100;/);
      assert.equal(editors.get(editor.document), connectionId);
    });

    test('records history and registers saved query and transaction commands', async () => {
      const { editors, history, saved } = await api();
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select count(*) from people;' });
      await editors.set(document, connectionId);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('dataStudio.runQuery');
      const [latest] = history.list();
      assert.equal(latest.sql, 'select count(*) from people');
      assert.equal(latest.connectionId, connectionId);
      assert.equal(latest.rows, 1);
      const query = await saved.add({ name: 'People count', sql: latest.sql, connectionId });
      assert.ok(saved.list().some((q) => q.id === query.id));
      await saved.remove(query.id);
      const commands = await vscode.commands.getCommands(true);
      for (const id of [
        'dataStudio.searchQueries',
        'dataStudio.saveQuery',
        'dataStudio.clearHistory',
        'dataStudio.commit',
        'dataStudio.rollback',
        'dataStudio.toggleAutoCommit',
      ]) {
        assert.ok(commands.includes(id), `${id} is registered`);
      }
    });

    test('refuses to change data on a read-only connection', async () => {
      const { store, editors, manager } = await api();
      const roDir = mkdtempSync(join(tmpdir(), 'ds-e2e-ro-'));
      const roPath = join(roDir, 'readonly.db');
      writeFileSync(roPath, '');
      const roId = 'e2e-sqlite-readonly';
      const seed = new SqliteAdapter({ filePath: roPath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await seed.connect();
      await seed.query('create table items (id integer primary key, name text)', [], { maxRows: 1 });
      await seed.query("insert into items values (1, 'original')", [], { maxRows: 1 });
      await seed.close();

      await store.save(
        { id: roId, name: 'E2E read-only', dialect: 'sqlite', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath: roPath, ssh: null, environment: 'none', readOnly: true },
        { password: '', sshSecret: '' },
      );
      try {
        const document = await vscode.workspace.openTextDocument({ language: 'sql', content: "update items set name = 'changed' where id = 1;" });
        await editors.set(document, roId);
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('dataStudio.runQuery');

        const check = new SqliteAdapter({ filePath: roPath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
        await check.connect();
        const result = await check.query('select id, name from items', [], { maxRows: 10 });
        await check.close();
        assert.deepEqual(result.rows, [[1, 'original']]);
      } finally {
        await manager.disconnect(roId);
        await store.remove(roId);
      }
      assert.equal(store.get(roId), undefined);
    });

    test('opens a table that has a foreign key', async () => {
      const { editors } = await api();
      const document = await vscode.workspace.openTextDocument({
        language: 'sql',
        content: 'create table orders (id integer primary key, person_id integer references people(id));\ninsert into orders values (10, 1);',
      });
      await editors.set(document, connectionId);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('dataStudio.runQuery');

      const check = new SqliteAdapter({ filePath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await check.connect();
      const fks = await check.query("select \"table\", \"from\", \"to\" from pragma_foreign_key_list('orders')", [], { maxRows: 10 });
      const rows = await check.query('select id, person_id from orders', [], { maxRows: 10 });
      await check.close();
      assert.deepEqual(fks.rows, [['people', 'person_id', 'id']]);
      assert.deepEqual(rows.rows, [[10, 1]]);

      await vscode.commands.executeCommand('dataStudio.openTable', {
        type: 'table',
        scope: { connectionId },
        table: { schema: 'main', name: 'orders' },
        kind: 'table',
      });
      const findTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label === 'orders');
      for (let i = 0; i < 50 && !findTab(); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(findTab(), 'orders tab is open');
    });

    test('keeps manual-commit changes private until commit, and undoes them on rollback (PostgreSQL)', async function () {
      // Uses the integration-test container; skipped when it is not running.
      const { PostgresAdapter } = await import('../../src/adapters/postgres');
      const target = { host: '127.0.0.1', port: 55432, user: 'ds_test', password: 'ds_test_pw', database: 'ds_test', ssl: false, sslVerify: true };
      const observer = new PostgresAdapter(target);
      try {
        await observer.connect();
        // Cleanup must never hang the suite behind a lock another session still holds briefly.
        await observer.query("SET lock_timeout = '10s'", [], { maxRows: 1 });
      } catch {
        this.skip();
      }
      const { store, editors, transactions, manager } = await api();
      const pgId = 'e2e-pg';
      await store.save(
        { id: pgId, name: 'E2E PG', dialect: 'postgres', host: target.host, port: target.port, user: target.user, database: target.database,
          ssl: false, sslVerify: true, filePath: '', ssh: null, environment: 'none', readOnly: false },
        { password: target.password, sshSecret: '' },
      );
      const count = async () => Number((await observer.query('SELECT count(*) FROM ds_tx', [], { maxRows: 1 })).rows[0][0]);
      try {
        await observer.query('DROP TABLE IF EXISTS ds_tx', [], { maxRows: 1 });
        await observer.query('CREATE TABLE ds_tx (id integer primary key)', [], { maxRows: 1 });
        const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'insert into ds_tx values (1);' });
        await editors.set(document, pgId);
        await vscode.window.showTextDocument(document);
        await transactions.setManual(document, pgId, undefined, true);

        await vscode.commands.executeCommand('dataStudio.runQuery');
        assert.equal(await count(), 0, 'uncommitted insert is invisible to other sessions');
        await transactions.rollback(document);
        assert.equal(await count(), 0, 'rolled back');

        // Run Query acts on the active editor; make sure it is this one again.
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('dataStudio.runQuery');
        await transactions.commit(document);
        assert.equal(await count(), 1, 'committed insert is visible');
      } finally {
        await observer.query('DROP TABLE IF EXISTS ds_tx', [], { maxRows: 1 }).catch(() => undefined);
        await observer.close();
        await manager.disconnect(pgId);
        await store.remove(pgId);
      }
    });

    test('shows favorite and recent tables first under the connection', async () => {
      const { explorer, store, shortcuts } = await api();
      const config = store.get(connectionId);
      assert.ok(config);
      const people = { type: 'table', scope: { connectionId }, table: { schema: 'main', name: 'people' }, kind: 'table' } as const;
      await shortcuts.clearRecent(connectionId);
      await vscode.commands.executeCommand('dataStudio.openTable', { ...people, table: { schema: 'main', name: 'orders' } });
      await vscode.commands.executeCommand('dataStudio.openTable', people);
      await vscode.commands.executeCommand('dataStudio.addFavorite', people);

      const top = await explorer.getChildren({ type: 'connection', config });
      assert.deepEqual(
        top.slice(0, 2).map((n) => (n.type === 'shortcuts' ? n.list : n.type)),
        ['favorites', 'recent'],
      );
      assert.ok(top.some((n) => n.type === 'folder' && n.label.startsWith('Tables')), 'schema folders follow the shortcuts');
      const [favorite] = await explorer.getChildren(top[0]);
      assert.ok(favorite.type === 'table' && favorite.table.name === 'people');
      const item = explorer.getTreeItem(favorite);
      assert.equal(item.contextValue, 'table.favorite');
      assert.equal(item.command?.command, 'dataStudio.openTable');
      assert.ok((await explorer.getChildren(favorite)).length > 0, 'a favorite expands like the table itself');
      const recent = await explorer.getChildren(top[1]);
      assert.deepEqual(recent.map((n) => (n.type === 'table' ? n.table.name : '')), ['people', 'orders']);

      await vscode.commands.executeCommand('dataStudio.removeFavorite', favorite);
      await vscode.commands.executeCommand('dataStudio.clearRecentTables', top[1]);
      const after = await explorer.getChildren({ type: 'connection', config });
      assert.ok(!after.some((n) => n.type === 'shortcuts'), 'empty Favorites and Recent folders are hidden');
    });

    test('drags SQL names of tree nodes, quoted only where needed', async () => {
      const { dragAndDrop } = await api();
      const scope = { connectionId };
      const dataTransfer = new vscode.DataTransfer();
      dragAndDrop.handleDrag(
        [
          { type: 'table', scope, table: { schema: 'main', name: 'people' }, kind: 'table' },
          { type: 'table', scope, table: { schema: 'main', name: 'Order Items' }, kind: 'table' },
          { type: 'leaf', id: 'c', label: 'select', icon: 'x', object: { kind: 'column', scope, schema: 'main', name: 'select', table: 'people' } },
          { type: 'connectionFolder', name: 'not an object' },
        ],
        dataTransfer,
        new vscode.CancellationTokenSource().token,
      );
      assert.ok(dragAndDrop.dragMimeTypes.includes('text/plain'));
      assert.equal(await dataTransfer.get('text/plain')?.asString(), 'people, "Order Items", "select"');
    });

    test('duplicates a connection with its folder and secrets', async () => {
      const { store } = await api();
      const id = 'e2e-duplicate-source';
      await store.save(
        { id, name: 'E2E Dup', dialect: 'postgres', host: '127.0.0.1', port: 5432, user: 'u', database: 'd', ssl: false, sslVerify: true,
          filePath: '', ssh: null, environment: 'staging', readOnly: true, folder: 'E2E Folder' },
        { password: 'pw-for-e2e', sshSecret: 'ssh-for-e2e' },
      );
      const created: string[] = [];
      try {
        const node = { type: 'connection', config: store.get(id) };
        await vscode.commands.executeCommand('dataStudio.duplicateConnection', node);
        await vscode.commands.executeCommand('dataStudio.duplicateConnection', node);
        const copies = store.list().filter((c) => c.name.startsWith('E2E Dup ('));
        created.push(...copies.map((c) => c.id));
        assert.deepEqual(copies.map((c) => c.name).sort(), ['E2E Dup (copy 2)', 'E2E Dup (copy)']);
        for (const copy of copies) {
          assert.notEqual(copy.id, id);
          assert.equal(copy.folder, 'E2E Folder');
          assert.equal(copy.environment, 'staging');
          assert.equal(copy.readOnly, true);
          assert.deepEqual(await store.getSecrets(copy.id), { password: 'pw-for-e2e', sshSecret: 'ssh-for-e2e' });
        }
      } finally {
        for (const copyId of [id, ...created]) await store.remove(copyId);
      }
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
