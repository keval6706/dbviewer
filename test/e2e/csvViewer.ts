/** CSV files opened from the Explorer. They must never create a connection or need DuckDB. */
import * as assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { DataStudioApi } from '../../src/extension';
import type { CsvViewerStatus } from '../../src/features/csvViewer/page';

export function defineCsvViewerTests(api: () => Promise<DataStudioApi>): void {
  suite('CSV files from the Explorer', function () {
    this.timeout(60_000);
    const dir = mkdtempSync(join(tmpdir(), 'ds-e2e-csv-'));
    const file = join(dir, 'orders [2026].csv');
    const original = 'id,customer,amount\n1,"Ann, Pune",10\n2,Bob,9\n3,ann,100\n';
    writeFileSync(file, original);
    const open = (path: string): Thenable<unknown> => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path));

    async function viewer(what: string, ready: (status: CsvViewerStatus) => boolean): Promise<CsvViewerStatus> {
      const { csvFiles } = await api();
      const until = Date.now() + 20_000;
      for (;;) {
        const found = csvFiles.viewers().find(ready);
        if (found) return found;
        if (Date.now() > until) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(csvFiles.viewers())}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    const shows = (path: string, rows: number) => (s: CsvViewerStatus): boolean => s.uri.fsPath === vscode.Uri.file(path).fsPath && s.page?.total === rows;
    suiteTeardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

    test('opens as a table without a connection, and searches and sorts', async () => {
      const { store } = await api();
      const before = store.list().length;
      await open(file);
      const page = await viewer('the rows', shows(file, 3));
      assert.deepEqual(page.file?.columns, ['id', 'customer', 'amount']);
      assert.deepEqual(page.page?.rows[0], ['1', 'Ann, Pune', '10']);

      await page.send({ type: 'query', query: { offset: 0, search: 'ANN', sort: { column: 2, descending: true } } });
      const found = await viewer('the search', shows(file, 2));
      assert.deepEqual(found.page?.numbers, [3, 1]);
      assert.equal(store.list().length, before, 'no connection was created');
    });

    test('shows changes to the file, and keeps the search', async () => {
      writeFileSync(file, `${original}4,Annika,5\n`);
      const page = await viewer('the new row', shows(file, 3));
      assert.deepEqual(page.page?.numbers, [3, 1, 4]);
      writeFileSync(file, original);
      await viewer('the old rows', shows(file, 2));
    });

    test('reads the file again with other options', async () => {
      const page = await viewer('the table', shows(file, 2));
      await page.send({ type: 'query', query: { offset: 0, search: '', sort: null } });
      await page.send({ type: 'options', options: { hasHeader: false, delimiter: ',' } });
      const all = await viewer('the header as a row', shows(file, 4));
      assert.deepEqual(all.file?.columns, ['Column 1', 'Column 2', 'Column 3']);
    });

    test('switches to the text editor and back', async () => {
      const page = await viewer('the table', shows(file, 4));
      await page.send({ type: 'openAsText' });
      assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, vscode.Uri.file(file).fsPath);
      await vscode.commands.executeCommand('workbench.action.closeOtherEditors');
      // As the title-bar button does. Without the file the command falls back to the active
      // editor, which can briefly be unset while the other tabs close.
      await vscode.commands.executeCommand('dataStudio.openCsvViewer', vscode.Uri.file(file));
      await viewer('the table again', shows(file, 3));
    });

    test('keeps the text editor for diffs', async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      const other = join(dir, 'other.csv');
      writeFileSync(other, 'id\n1\n');
      await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(file), vscode.Uri.file(other), 'Changes');
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      assert.ok(tab?.input instanceof vscode.TabInputTextDiff, 'a text diff');
      assert.equal((await api()).csvFiles.viewers().length, 0);
    });

    test('explains files that are not text', async () => {
      const path = join(dir, 'workbook.csv');
      writeFileSync(path, Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 1]));
      await open(path);
      const page = await viewer('the explanation', (s) => s.failure !== undefined);
      assert.match(page.failure ?? '', /doesn't contain text/);
    });

    test('notices changes made right after opening, before VS Code watches the folder', async () => {
      // A new folder each time: VS Code may already be watching one that was used before.
      for (let round = 0; round < 5; round++) {
        const path = join(mkdtempSync(join(tmpdir(), 'ds-e2e-csv-new-')), 'new.csv');
        writeFileSync(path, 'id\n1\n');
        await open(path);
        await viewer('the first row', shows(path, 1));
        writeFileSync(path, 'id\n1\n2\n');
        await viewer(`the second row, round ${round + 1}`, shows(path, 2));
      }
    });
  });
}
