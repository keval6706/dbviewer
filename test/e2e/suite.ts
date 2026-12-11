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
import type { ObjectDeps } from '../../src/features/objects/execute';
import { OBJECT_COMMANDS, runObjectCommand } from '../../src/features/objects/index';
import type { ObjectUi } from '../../src/features/objects/ui';

const EXTENSION_ID = 'internal.data-studio';

async function api(): Promise<DataStudioApi> {
  const extension = vscode.extensions.getExtension<DataStudioApi>(EXTENSION_ID);
  assert.ok(extension, 'extension is installed');
  return extension.activate();
}

/** Answers object-command prompts from a queue: input text, or the label of the item to pick. Confirms every modal. */
function scriptedUi(): ObjectUi & { answers: string[]; errors: string[]; confirmations: string[] } {
  const answers: string[] = [];
  const errors: string[] = [];
  const confirmations: string[] = [];
  const next = (): string => {
    const answer = answers.shift();
    assert.ok(answer !== undefined, 'a prompt had no scripted answer');
    return answer;
  };
  return {
    answers,
    errors,
    confirmations,
    async input(options) {
      const value = next();
      // A typed confirmation that does not match is refused by validation; treat it like Escape.
      return options.validate?.(value) === undefined ? value : undefined;
    },
    async pick(items) {
      const label = next();
      return items.find((i) => i.label === label);
    },
    async pickMany(items) {
      const labels = next().split(',');
      return items.filter((i) => labels.includes(i.label));
    },
    async confirm(_message, detail) {
      confirmations.push(detail);
      return true;
    },
    info: () => undefined,
    error: (message) => void errors.push(message),
  };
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

    test('manages objects from the tree: duplicate, add/rename column, drop with typed confirmation', async () => {
      const api_ = await api();
      const commands = await vscode.commands.getCommands(true);
      for (const id of Object.keys(OBJECT_COMMANDS)) {
        assert.ok(commands.includes(id), `${id} is registered`);
      }
      const ui = scriptedUi();
      const deps: ObjectDeps = {
        manager: api_.manager,
        ui,
        history: api_.history,
        refreshExplorer: () => api_.explorer.refresh(),
        openEditor: async () => undefined,
        closeTables: () => undefined,
      };
      const people = { type: 'table', scope: { connectionId }, table: { schema: 'main', name: 'people' }, kind: 'table' };
      const copy = { ...people, table: { schema: 'main', name: 'people_copy' } };
      const column = (name: string) => ({ type: 'leaf', object: { kind: 'column', scope: { connectionId }, schema: 'main', name, table: 'people_copy' } });

      ui.answers.push('people_copy', 'Structure and data');
      await runObjectCommand('dataStudio.duplicateTable', deps, people);
      ui.answers.push('nickname', 'TEXT', 'Allow NULL', "'none'");
      await runObjectCommand('dataStudio.addColumn', deps, copy);
      ui.answers.push('alias');
      await runObjectCommand('dataStudio.renameObject', deps, column('nickname'));
      assert.deepEqual(ui.errors, []);
      assert.match(ui.confirmations[0], /INSERT INTO "people_copy" \("id", "name"\) SELECT "id", "name" FROM "people";/);

      const check = new SqliteAdapter({ filePath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await check.connect();
      const rows = await check.query('select id, name, alias from people_copy', [], { maxRows: 10 });
      await check.close();
      assert.deepEqual(rows.rows, [[1, 'Ann', 'none']]);
      assert.ok(api_.history.list().some((h) => h.sql.startsWith('ALTER TABLE "people_copy" RENAME COLUMN')), 'recorded in history');

      // A wrong typed name cancels the drop; the exact name runs it.
      ui.answers.push('people');
      await runObjectCommand('dataStudio.dropObject', deps, copy);
      assert.ok((await api_.manager.adapter(connectionId).then((a) => a.listTables('main'))).some((t) => t.name === 'people_copy'), 'not dropped');
      ui.answers.push('people_copy');
      await runObjectCommand('dataStudio.dropObject', deps, copy);
      const tables = await (await api_.manager.adapter(connectionId)).listTables('main');
      assert.ok(!tables.some((t) => t.name === 'people_copy'), 'dropped');
      assert.deepEqual(ui.answers, [], 'every answer was used');
    });

    test('refuses object changes on a read-only connection', async () => {
      const { store, manager } = await api();
      const roId = 'e2e-sqlite-objects-ro';
      await store.save(
        { id: roId, name: 'E2E objects read-only', dialect: 'sqlite', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath, ssh: null, environment: 'none', readOnly: true },
        { password: '', sshSecret: '' },
      );
      try {
        const ui = scriptedUi();
        const deps: ObjectDeps = { manager, ui, refreshExplorer: () => undefined, openEditor: async () => undefined, closeTables: () => undefined };
        await runObjectCommand('dataStudio.truncateTable', deps, { type: 'table', scope: { connectionId: roId }, table: { schema: 'main', name: 'people' }, kind: 'table' });
        assert.equal(ui.errors.length, 1);
        assert.match(ui.errors[0], /read-only connection/);
        assert.deepEqual(ui.confirmations, [], 'nothing was offered to run');
      } finally {
        await manager.disconnect(roId);
        await store.remove(roId);
      }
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
