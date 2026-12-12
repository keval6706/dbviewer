/**
 * DuckDB inside VS Code. Runs only when runTest.mjs passes the engine from node_modules: without it
 * the extension would ask to download one, which a test must never do.
 */
import * as assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { ConnectionConfig } from '../../src/connections/model';
import type { DataStudioApi } from '../../src/extension';

function connection(id: string, filePath: string): ConnectionConfig {
  return {
    id, name: id, dialect: 'duckdb', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath, ssh: null, environment: 'none', readOnly: false,
  };
}

export function defineDuckDbTests(api: () => Promise<DataStudioApi>): void {
  suite('DuckDB in VS Code', function () {
    this.timeout(60_000);
    const dir = mkdtempSync(join(tmpdir(), 'ds-e2e-duckdb-'));
    const homeFolder = join(homedir(), '.duckdb');
    const hadHomeFolder = existsSync(homeFolder);
    const ids = ['e2e-csv', 'e2e-parquet'];

    suiteSetup(function () {
      if (!process.env.DATASTUDIO_DUCKDB_ENGINE) this.skip();
    });

    suiteTeardown(async () => {
      const { store, manager } = await api();
      for (const id of ids) {
        await manager.disconnect(id);
        await store.remove(id);
      }
    });

    test('queries a Parquet file from a SQL editor, with its tree and completions', async () => {
      const { store, manager, editors, explorer, history } = await api();
      const none = { password: '', sshSecret: '' };
      const csv = join(dir, 'source.csv');
      const parquet = join(dir, 'city sales.parquet');
      writeFileSync(csv, 'city,amount\nPune,10\nOslo,32\n');
      await store.save(connection(ids[0], csv), none);
      const source = await manager.adapter(ids[0]);
      await source.query(`COPY source TO '${parquet.replaceAll("'", "''")}' (FORMAT parquet)`, [], { maxRows: 1 });
      assert.ok(existsSync(parquet));

      await store.save(connection(ids[1], parquet), none);
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content: 'select sum(amount) as total from city_sales;' });
      await editors.set(document, ids[1]);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('dataStudio.runQuery');
      assert.ok(manager.isConnected(ids[1]), 'connected on first run');
      const entry = history.list().find((h) => h.connectionId === ids[1]);
      assert.ok(entry && !entry.error, `the query succeeded: ${entry?.error ?? 'no history entry'}`);

      const node = explorer.connectionNode(ids[1]);
      assert.ok(node);
      const [schema] = await explorer.getChildren(node);
      assert.equal(schema.type === 'schema' && schema.schema, 'main');
      const folders = await explorer.getChildren(schema);
      const views = folders.find((f) => f.type === 'folder' && f.label === 'Views (1)');
      assert.ok(views, 'the file is listed as a view');

      const completions = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider', document.uri, new vscode.Position(0, 'select '.length),
      );
      assert.ok(completions.items.some((i) => i.label === 'amount'), 'suggests the columns of the file');
    });

    test('keeps extensions out of the home folder', async () => {
      const { manager } = await api();
      const adapter = await manager.adapter(ids[1]);
      const error = await adapter.query('LOAD spatial', [], { maxRows: 1 }).catch((e: unknown) => e);
      assert.match(String(error), /duckdb-extensions/);
      assert.equal(existsSync(homeFolder), hadHomeFolder);
    });
  });
}
