import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { QueryResult } from '../shared/types';
import { splitStatements, statementAt } from '../sql/splitStatements';
import { errorMessage } from '../util/errors';
import { ResultsPanel } from '../webview/resultsPanel';
import type { EditorConnections } from './editorConnections';

export type RunScope = 'all' | 'selectionOrStatement' | { readonly start: number; readonly end: number };

function maxRows(): number {
  return vscode.workspace.getConfiguration('dataStudio').get<number>('maxQueryRows', 10_000);
}

/** Picks the SQL text to run: an explicit range, the selection, the statement under the cursor, or the whole file. */
function sqlToRun(editor: vscode.TextEditor, scope: RunScope, mysqlSyntax: boolean): string {
  const document = editor.document;
  if (typeof scope === 'object') {
    return document.getText().slice(scope.start, scope.end);
  }
  if (scope === 'all') {
    return document.getText();
  }
  if (!editor.selection.isEmpty) {
    return document.getText(editor.selection);
  }
  const spans = splitStatements(document.getText(), mysqlSyntax);
  return statementAt(spans, document.offsetAt(editor.selection.active))?.text ?? '';
}

export class QueryRunner {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly manager: ConnectionManager,
    private readonly editors: EditorConnections,
  ) {}

  async run(editor: vscode.TextEditor, scope: RunScope): Promise<void> {
    const connectionId = await this.editors.resolve(editor.document);
    if (!connectionId) {
      return;
    }
    const config = this.manager.config(connectionId);
    const text = sqlToRun(editor, scope, config.dialect === 'mysql');
    const statements = splitStatements(text, config.dialect === 'mysql').map((s) => s.text);
    if (statements.length === 0) {
      void vscode.window.showInformationMessage('There is no SQL to run here.');
      return;
    }
    const title = editor.document.isUntitled ? config.name : vscode.workspace.asRelativePath(editor.document.uri);
    const panel = ResultsPanel.for(this.extensionUri, editor.document.uri, title);
    panel.running();

    const results: QueryResult[] = [];
    try {
      const adapter = await this.manager.adapter(connectionId);
      // Statements run one at a time so each gets its own result tab and errors point at one statement.
      for (const sql of statements) {
        results.push(await adapter.query(sql, [], { maxRows: maxRows() }));
      }
      panel.show(results, null);
    } catch (error) {
      const failed = statements[results.length];
      const where = statements.length > 1 ? ` (statement ${results.length + 1} of ${statements.length})` : '';
      panel.show(results, `${errorMessage(error)}${where}\n\n${failed ?? ''}`);
    }
  }
}
