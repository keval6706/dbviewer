/**
 * End-to-end checks that run inside a real VS Code window (see runTest.mjs).
 * They drive the registered commands and providers against a temporary SQLite file.
 */
import * as assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Mocha from 'mocha';
import * as vscode from 'vscode';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DataStudioApi } from '../../src/extension';
import type { ObjectDeps } from '../../src/features/objects/execute';
import { OBJECT_COMMANDS, runObjectCommand } from '../../src/features/objects/index';
import type { ObjectUi } from '../../src/features/objects/ui';
import { canonicalPath } from '../../src/features/openedFiles/paths';
import type { FileOverviewStatus } from '../../src/features/openedFiles/fileOverview';
import { defineCsvViewerTests } from './csvViewer';
import { defineDuckDbTests } from './duckdb';
import { defineParquetTests } from './parquetFiles';

const EXTENSION_ID = 'KevalGangani.data-studio';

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

/** Polls until `find` returns something, or fails after `ms`. */
async function waitFor<T>(what: string, find: () => T | undefined, ms = 20_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== undefined) return found;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The overview of the file once it reached `phase` (and, when ready, finished counting rows). */
async function overviewOf(path: string, phase: FileOverviewStatus['phase']): Promise<FileOverviewStatus> {
  const { sqliteFiles } = await api();
  const target = canonicalPath(path);
  return waitFor(`the ${phase} overview of ${path}`, () =>
    sqliteFiles.overviews().find(
      (o) => canonicalPath(o.path) === target && o.phase === phase && (phase !== 'ready' || o.counted === o.objects.length),
    ),
  );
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
        'dataStudio.runQueryToFile',
        'dataStudio.installDuckDB',
        'dataStudio.removeDuckDB',
        'dataStudio.queryWithDuckDB',
        'dataStudio.openCsvViewer',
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

    test('runs a script with a trigger body (BEGIN … END) as whole statements', async () => {
      const { editors } = await api();
      const content = [
        'create table ztrg_items (id integer primary key, qty integer);',
        'create table ztrg_log (item integer, note text);',
        'create trigger ztrg_items_ai after insert on ztrg_items begin',
        "  insert into ztrg_log values (new.id, 'added;');",
        "  update ztrg_log set note = note || case when new.qty > 1 then ' many' else ' one' end where item = new.id;",
        'end;',
        'insert into ztrg_items values (1, 5);',
      ].join('\n');
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content });
      await editors.set(document, connectionId);
      await vscode.window.showTextDocument(document);
      const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri);
      assert.equal(lenses.length, 4, 'one Run lens per statement, the trigger included');
      await vscode.commands.executeCommand('dataStudio.runQuery');

      const check = new SqliteAdapter({ filePath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await check.connect();
      const result = await check.query('select item, note from ztrg_log', [], { maxRows: 10 });
      // Leave the database as later tests expect it: one table.
      await check.query('drop table ztrg_items', [], { maxRows: 1 });
      await check.query('drop table ztrg_log', [], { maxRows: 1 });
      await check.close();
      await (await api()).manager.disconnect(connectionId);
      assert.deepEqual(result.rows, [[1, 'added; many']]);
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

    test('expands * and completes JOIN conditions from foreign keys', async () => {
      const { editors } = await api();
      const labelOf = (i: vscode.CompletionItem): string => (typeof i.label === 'string' ? i.label : i.label.label);
      const textOf = (i: vscode.CompletionItem | undefined): string =>
        i?.insertText instanceof vscode.SnippetString ? i.insertText.value : String(i?.insertText ?? '');
      const complete = async (content: string, caret: string): Promise<vscode.CompletionItem[]> => {
        const document = await vscode.workspace.openTextDocument({ language: 'sql', content });
        await editors.set(document, connectionId);
        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
          'vscode.executeCompletionItemProvider',
          document.uri,
          document.positionAt(content.indexOf(caret) + caret.length),
        );
        return list.items;
      };

      const star = (await complete('select * from orders o', 'select *')).find((i) => labelOf(i) === 'Expand * into columns');
      assert.equal(textOf(star), 'o.id, o.person_id');

      const conditions = await complete('select * from orders o join people p on ', ' on ');
      assert.ok(conditions.some((i) => labelOf(i) === 'p.id = o.person_id'), 'suggests the FK join condition');

      const tables = await complete('select * from people p join ', 'join ');
      const join = tables.find((i) => labelOf(i) === 'orders' && i.insertText instanceof vscode.SnippetString);
      assert.equal(textOf(join), 'orders o ON o.person_id = p.id$0');

      const columns = await complete('select p. from people p', 'p.');
      assert.ok(columns.some((i) => labelOf(i) === 'name'), 'suggests columns of the aliased table');

      const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select p.* from people p' });
      await editors.set(document, connectionId);
      const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
        'vscode.executeCodeActionProvider',
        document.uri,
        new vscode.Range(0, 9, 0, 9),
      );
      const expand = actions.find((a) => a.title === 'Expand * into columns');
      assert.ok(expand?.edit, 'offers the expand-star code action');
      await vscode.workspace.applyEdit(expand.edit);
      assert.equal(document.getText(), 'select p.id, p.name from people p');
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

    test('gives views their own contextValue and lists objects for Go to Table/Object', async () => {
      const { explorer, manager } = await api();
      const adapter = await manager.adapter(connectionId);
      await adapter.query('CREATE VIEW IF NOT EXISTS people_names AS SELECT name FROM people', [], { maxRows: 1 });
      await vscode.commands.executeCommand('dataStudio.refresh');

      const scope = { connectionId };
      const view = { type: 'table', scope, table: { schema: 'main', name: 'people_names' }, kind: 'view' } as const;
      assert.equal(explorer.getTreeItem(view).contextValue, 'table.view');
      assert.equal(explorer.getTreeItem({ ...view, kind: 'materializedView' }).contextValue, 'table.matview');
      assert.equal(explorer.getTreeItem({ ...view, table: { schema: 'main', name: 'people' }, kind: 'table' }).contextValue, 'table');

      const commands = await vscode.commands.getCommands(true);
      assert.ok(commands.includes('dataStudio.goToObject'), 'Go to Table/Object is registered');
      const items = await vscode.commands.executeCommand<{ label: string; description: string; kind: string; name: string; connectionId: string }[]>(
        'dataStudio.listObjects',
      );
      const ours = items.filter((i) => i.connectionId === connectionId);
      const people = ours.find((i) => i.name === 'people');
      assert.ok(people, 'lists the people table');
      assert.equal(people.label, '$(table) people');
      assert.equal(people.description, 'table · E2E');
      assert.equal(ours.find((i) => i.name === 'people_names')?.kind, 'view');

      const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'people_nam');
      const symbol = symbols.find((s) => s.name === 'people_names');
      assert.ok(symbol, 'Cmd+T finds the view');
      const definition = await vscode.workspace.openTextDocument(symbol.location.uri);
      assert.match(definition.getText(), /CREATE VIEW/i);
      await adapter.query('DROP VIEW people_names', [], { maxRows: 1 });
      await vscode.commands.executeCommand('dataStudio.refresh');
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

    test('runs the statement at the cursor to a CSV file with every row', async () => {
      const { editors, manager } = await api();
      const adapter = await manager.adapter(connectionId);
      await adapter.query('CREATE TABLE IF NOT EXISTS many (id integer primary key, label text)', [], { maxRows: 1 });
      await adapter.query("WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 30) INSERT INTO many SELECT n, 'row ' || n FROM s", [], { maxRows: 1 });
      const settings = vscode.workspace.getConfiguration('dataStudio');
      await settings.update('maxQueryRows', 10, vscode.ConfigurationTarget.Global);
      try {
        const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select 1;\n-- title: All rows\nselect id, label from many order by id;\n' });
        await editors.set(document, connectionId);
        const editor = await vscode.window.showTextDocument(document);
        const inSecond = document.positionAt(document.getText().indexOf('from many'));
        editor.selection = new vscode.Selection(inSecond, inSecond);
        const out = join(mkdtempSync(join(tmpdir(), 'ds-e2e-out-')), 'many.csv');
        await vscode.commands.executeCommand('dataStudio.runQueryToFile', { path: out });
        const lines = readFileSync(out, 'utf8').trimEnd().split('\r\n');
        assert.equal(lines.length, 31, 'header and all 30 rows, past maxQueryRows');
        assert.equal(lines[0], 'id,label');
        assert.equal(lines[30], '30,row 30');
      } finally {
        await settings.update('maxQueryRows', undefined, vscode.ConfigurationTarget.Global);
      }
    });

    test('opens SQLite files from the Explorer in Data Studio, reusing one connection per file', async () => {
      const { store, manager } = await api();
      const openDir = mkdtempSync(join(tmpdir(), 'ds-e2e-open-'));
      const dbPath = join(openDir, 'finance.db');
      writeFileSync(dbPath, '');
      const seed = new SqliteAdapter({ filePath: dbPath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await seed.connect();
      await seed.query('CREATE TABLE accounts (id integer primary key, name text)', [], { maxRows: 1 });
      await seed.query("INSERT INTO accounts VALUES (1, 'Cash'), (2, 'Bank')", [], { maxRows: 1 });
      await seed.query('CREATE VIEW named AS SELECT name FROM accounts', [], { maxRows: 1 });
      await seed.close();
      const forFile = () => store.list().filter((c) => c.dialect === 'sqlite' && canonicalPath(c.filePath) === canonicalPath(dbPath));
      try {
        const uri = vscode.Uri.file(dbPath);
        await vscode.commands.executeCommand('vscode.openWith', uri, 'dataStudio.sqliteFile');
        const first = await overviewOf(dbPath, 'ready');
        assert.deepEqual(first.objects, ['accounts', 'named']);
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');

        // A plain open uses the default association from the customEditors contribution.
        await vscode.commands.executeCommand('vscode.open', uri);
        const second = await overviewOf(dbPath, 'ready');
        assert.equal(second.connectionId, first.connectionId);
        const matches = forFile();
        assert.equal(matches.length, 1, 'exactly one connection for the file');
        assert.equal(matches[0]?.name, 'finance.db');
        assert.equal(matches[0]?.folder, 'Opened files');
        assert.equal(store.isUnsaved(matches[0]?.id ?? ''), false);
        assert.ok(manager.isConnected(matches[0]?.id ?? ''), 'connected when the editor opened');

        const notesPath = join(openDir, 'notes.db');
        writeFileSync(notesPath, 'just some text, not a database');
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(notesPath));
        await overviewOf(notesPath, 'notDatabase');
        const emptyPath = join(openDir, 'empty.sqlite');
        writeFileSync(emptyPath, '');
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(emptyPath));
        await overviewOf(emptyPath, 'notDatabase');
        const corruptPath = join(openDir, 'broken.db');
        writeFileSync(corruptPath, Buffer.concat([Buffer.from('SQLite format 3\u0000', 'latin1'), Buffer.alloc(4000, 0x78)]));
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(corruptPath));
        await overviewOf(corruptPath, 'error');
        const others = store.list().filter((c) => c.dialect === 'sqlite' && [notesPath, emptyPath, corruptPath].map(canonicalPath).includes(canonicalPath(c.filePath)));
        assert.deepEqual(others, [], 'no connection for files that are not databases');
      } finally {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        for (const config of forFile()) {
          await manager.disconnect(config.id);
          await store.remove(config.id);
        }
      }
    });

    test('keeps the connection for an opened file in memory when saveOpenedFiles is off', async () => {
      const { store, manager } = await api();
      const settings = vscode.workspace.getConfiguration('dataStudio.sqlite');
      await settings.update('saveOpenedFiles', false, vscode.ConfigurationTarget.Global);
      const tempPath = join(mkdtempSync(join(tmpdir(), 'ds-e2e-unsaved-')), 'scratch.sqlite3');
      writeFileSync(tempPath, '');
      const seed = new SqliteAdapter({ filePath: tempPath, wasmPath: join(__dirname, '..', 'dist', 'sql-wasm.wasm') });
      await seed.connect();
      await seed.query('CREATE TABLE notes (id integer primary key)', [], { maxRows: 1 });
      await seed.close();
      try {
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(tempPath));
        const overview = await overviewOf(tempPath, 'ready');
        assert.ok(overview.connectionId && store.isUnsaved(overview.connectionId), 'connection is not saved');
        assert.equal(store.get(overview.connectionId)?.filePath, canonicalPath(tempPath));
      } finally {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await settings.update('saveOpenedFiles', undefined, vscode.ConfigurationTarget.Global);
        for (const config of store.list().filter((c) => c.dialect === 'sqlite' && canonicalPath(c.filePath) === canonicalPath(tempPath))) {
          await manager.disconnect(config.id);
          await store.remove(config.id);
        }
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
  defineCsvViewerTests(api);
  // Before the other DuckDB tests: it needs a window that has not loaded DuckDB yet.
  defineParquetTests(api);
  defineDuckDbTests(api);
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} e2e test(s) failed`)) : resolve()));
  });
}
