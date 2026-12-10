import * as vscode from 'vscode';
import { QueryCancelledError } from '../adapters/queryControl';
import type { ConnectionManager } from '../connections/manager';
import type { QueryResult } from '../shared/types';
import { splitStatements, statementAt } from '../sql/splitStatements';
import { errorMessage } from '../util/errors';
import { log } from '../util/log';
import { guardStatements } from './guard';
import type { QueryHistory } from './history';
import type { TransactionManager } from './transactions';
import { ResultsPanel } from '../webview/resultsPanel';
import type { EditorConnections } from './editorConnections';

export type RunScope = 'all' | 'selectionOrStatement' | { readonly start: number; readonly end: number };

function maxRows(): number {
  return vscode.workspace.getConfiguration('dataStudio').get<number>('maxQueryRows', 10_000);
}

const MAX_TIMEOUT_SECONDS = 86_400;

/** The configured statement timeout in milliseconds; 0 means no limit. */
export function queryTimeoutMs(): number {
  const seconds = vscode.workspace.getConfiguration('dataStudio').get<number>('queryTimeoutSeconds', 300);
  // setTimeout treats delays above 2^31-1 ms as 1 ms, so cap the setting at one day.
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_TIMEOUT_SECONDS) * 1000 : 0;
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
    private readonly transactions: TransactionManager,
    private readonly history?: QueryHistory,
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
    const guard = await guardStatements(config, statements);
    if (!guard.run) {
      if (guard.error) {
        ResultsPanel.for(this.extensionUri, editor.document.uri, title).show([], guard.error);
      }
      return;
    }
    const panel = ResultsPanel.for(this.extensionUri, editor.document.uri, title);
    const signal = panel.startRun();
    panel.running();
    const database = this.editors.database(editor.document);

    const results: QueryResult[] = [];
    try {
      const adapter = await this.transactions.adapterFor(editor.document, connectionId, database);
      // Statements run one at a time so each gets its own result tab and errors point at one statement.
      for (const sql of statements) {
        log.trace(`Running on "${config.name}": ${sql}`);
        const result = await adapter.query(sql, [], { maxRows: maxRows(), signal, timeoutMs: queryTimeoutMs() });
        log.info(`Statement on "${config.name}" finished in ${result.durationMs.toFixed(0)} ms (${result.columns.length ? `${result.rows.length} rows${result.truncated ? ', limited' : ''}` : `${result.affectedRows ?? 0} affected`})`);
        results.push(result);
        this.transactions.noteStatement(editor.document);
        await this.history?.record({ sql, connectionId, database, result });
      }
      if (panel.isCurrent(signal)) {
        panel.show(results, null);
      }
    } catch (error) {
      if (!panel.isCurrent(signal)) {
        // A newer run replaced this one, or the tab was closed: nothing to show.
        return;
      }
      if (signal.aborted && error instanceof QueryCancelledError) {
        const skipped = statements.length - results.length - 1;
        panel.show(results, `Query cancelled.${skipped > 0 ? ` ${skipped} later statement(s) were not run.` : ''}`);
        return;
      }
      log.warn(`Statement on "${config.name}" failed: ${errorMessage(error)}`);
      const failed = statements[results.length];
      if (failed) {
        await this.history?.record({ sql: failed, connectionId, database, error: errorMessage(error) });
      }
      const where = statements.length > 1 ? ` (statement ${results.length + 1} of ${statements.length})` : '';
      panel.show(results, `${errorMessage(error)}${where}\n\n${failed ?? ''}`);
    }
  }
}
