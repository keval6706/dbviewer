import * as vscode from 'vscode';
import { QueryCancelledError } from '../adapters/queryControl';
import type { ConnectionManager } from '../connections/manager';
import type { QueryErrorDetail, QueryResult, ServerMessage } from '../shared/types';
import type { StatementMessages } from '../shared/protocol';
import { ErrorDiagnostics } from './errorDiagnostics';
import { errorDetailOf, locateErrorDetail } from './errorDetail';
import type { RunOutput } from './resultTabs';
import { planRun, type PlannedStatement, type RunTarget } from './runPlan';
import { errorMessage } from '../util/errors';
import { log } from '../util/log';
import { guardStatements } from './guard';
import type { QueryHistory } from './history';
import type { TransactionManager } from './transactions';
import { ResultsPanel } from '../webview/resultsPanel';
import type { EditorConnections } from './editorConnections';
import type { Dialect } from '../shared/types';
import { bindAllParameters, parameterSpecs, type BoundStatement } from '../features/parameters/namedParameters';
import type { ParameterPrompt } from '../features/parameters/promptParameters';
import type { SqlSyntax } from '../sql/sqlLexer';

export type RunScope =
  | 'all'
  | 'selectionOrStatement'
  /** One statement at this range of the document, e.g. from a Run code lens. */
  | { readonly start: number; readonly end: number }
  /** Exactly these statements, e.g. when auto-refresh repeats the last run. */
  | { readonly statements: readonly PlannedStatement[] };

export type { PlannedStatement } from './runPlan';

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

/**
 * Picks the statements to run: an explicit range or the statement under the cursor (one statement,
 * as the splitter found it, so it is not split again), or the selection or whole file, split. Each
 * keeps its document offset (for error positions) and its `-- title:` name.
 */
function statementsToRun(editor: vscode.TextEditor, scope: RunScope, syntax: SqlSyntax): PlannedStatement[] {
  return planRun(editor.document.getText(), runTarget(editor, scope), syntax);
}

function runTarget(editor: vscode.TextEditor, scope: RunScope): RunTarget {
  const document = editor.document;
  if (typeof scope === 'object') {
    return 'statements' in scope ? { kind: 'statements', statements: scope.statements } : { kind: 'range', start: scope.start, end: scope.end };
  }
  if (scope === 'all') {
    return { kind: 'all' };
  }
  if (!editor.selection.isEmpty) {
    return { kind: 'selection', start: document.offsetAt(editor.selection.start), end: document.offsetAt(editor.selection.end) };
  }
  return { kind: 'cursor', offset: document.offsetAt(editor.selection.active) };
}

/** The statement the cursor is in, or the selection's statements, with titles. Used by Run Query to File. */
export function statementForEditor(editor: vscode.TextEditor, syntax: SqlSyntax): PlannedStatement[] {
  return statementsToRun(editor, 'selectionOrStatement', syntax);
}

export class QueryRunner implements vscode.Disposable {
  private parameterPrompt: ParameterPrompt | undefined;
  private readonly diagnostics = new ErrorDiagnostics();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly manager: ConnectionManager,
    private readonly editors: EditorConnections,
    private readonly transactions: TransactionManager,
    private readonly history?: QueryHistory,
  ) {}

  dispose(): void {
    this.diagnostics.dispose();
  }

  /** Turns on `:name`, `$1` and `?` parameters: they are asked for with this prompt before a run. */
  setParameterPrompt(prompt: ParameterPrompt | undefined): void {
    this.parameterPrompt = prompt;
  }

  /**
   * Asks for parameter values and rewrites the statements to use driver placeholders.
   * Undefined when the user cancels. Without a prompt, statements run unchanged.
   */
  async bindStatements(statements: readonly string[], dialect: Dialect): Promise<readonly BoundStatement[] | undefined> {
    const specs = this.parameterPrompt ? parameterSpecs(statements, dialect) : [];
    if (!this.parameterPrompt || specs.length === 0) {
      return statements.map((sql) => ({ sql, params: [] }));
    }
    const values = await this.parameterPrompt(specs);
    return values ? bindAllParameters(statements, dialect, values) : undefined;
  }

  async run(editor: vscode.TextEditor, scope: RunScope): Promise<void> {
    const connectionId = await this.editors.resolve(editor.document);
    if (!connectionId) {
      return;
    }
    const config = this.manager.config(connectionId);
    const planned = statementsToRun(editor, scope, config.dialect);
    const statements = planned.map((s) => s.sql);
    if (statements.length === 0) {
      void vscode.window.showInformationMessage('There is no SQL to run here.');
      return;
    }
    const title = editor.document.isUntitled ? config.name : vscode.workspace.asRelativePath(editor.document.uri);
    const blocked = this.transactions.blockedStatement(editor.document, statements);
    if (blocked) {
      ResultsPanel.for(this.extensionUri, editor.document.uri, title).showError(blocked);
      return;
    }
    const guard = await guardStatements(config, statements);
    if (!guard.run) {
      if (guard.error) {
        ResultsPanel.for(this.extensionUri, editor.document.uri, title).showError(guard.error);
      }
      return;
    }
    // Guard, transactions and history all see the original text; only the driver gets placeholders.
    const bound = await this.bindStatements(statements, config.dialect);
    if (!bound) {
      return;
    }
    const panel = ResultsPanel.for(this.extensionUri, editor.document.uri, title);
    // Auto-refresh repeats exactly these statements, not whatever the editor holds by then.
    panel.setRerun(() => this.run(editor, { statements: planned }));
    const signal = panel.startRun();
    panel.running();
    this.diagnostics.clear(editor.document);
    const database = this.editors.database(editor.document);

    const outputs: RunOutput[] = [];
    const messages: StatementMessages[] = [];
    const manual = this.transactions.isManual(editor.document);
    let collected: ServerMessage[] = [];
    try {
      // Statements run one at a time so each gets its own result tab and errors point at one statement.
      for (const [index, { sql, title: tabTitle }] of planned.entries()) {
        collected = [];
        const onMessage = (message: ServerMessage) => void collected.push(message);
        // Asked per statement: in manual mode a statement may have ended the transaction (COMMIT,
        // or MySQL DDL), and the next one must start a new transaction rather than autocommit.
        const adapter = await this.transactions.adapterFor(editor.document, connectionId, database, sql, manual);
        log.trace(`Running on "${config.name}": ${sql}`);
        let result: QueryResult;
        try {
          const ran = await adapter.query(bound[index].sql, bound[index].params, { maxRows: maxRows(), signal, timeoutMs: queryTimeoutMs(), onMessage });
          // Show the statement as written (with :names), not the placeholder rewrite.
          result = { ...ran, sql };
        } catch (error) {
          this.transactions.noteStatement(editor.document, sql, false);
          throw error;
        }
        log.info(`Statement on "${config.name}" finished in ${result.durationMs.toFixed(0)} ms (${result.columns.length ? `${result.rows.length} rows${result.truncated ? ', limited' : ''}` : `${result.affectedRows ?? 0} affected`})`);
        outputs.push(tabTitle ? { result, title: tabTitle } : { result });
        messages.push({ statement: index, sql, ...(tabTitle ? { title: tabTitle } : {}), messages: collected });
        this.transactions.noteStatement(editor.document, sql, true);
        await this.recordHistory({ sql, connectionId, database, result });
      }
      if (panel.isCurrent(signal)) {
        panel.show({ outputs, error: null, messages });
      }
    } catch (error) {
      if (!panel.isCurrent(signal)) {
        // A newer run replaced this one, or the tab was closed: nothing to show.
        return;
      }
      const index = outputs.length;
      const failed = planned[index];
      if (signal.aborted && error instanceof QueryCancelledError) {
        const skipped = statements.length - index - 1;
        panel.show({ outputs, error: `Query cancelled.${skipped > 0 ? ` ${skipped} later statement(s) were not run.` : ''}`, messages });
        return;
      }
      log.warn(`Statement on "${config.name}" failed: ${errorMessage(error)}`);
      const detail = failed ? this.locateError(editor.document, error, failed, bound[index]?.sql ?? failed.sql) : errorDetailOf(error);
      if (failed) {
        messages.push({ statement: index, sql: failed.sql, ...(failed.title ? { title: failed.title } : {}), messages: collected, error: detail });
        await this.recordHistory({ sql: failed.sql, connectionId, database, error: errorMessage(error) });
      }
      const where = statements.length > 1 ? ` (statement ${index + 1} of ${statements.length})` : '';
      panel.show({ outputs, error: `${errorMessage(error)}${where}\n\n${failed?.sql ?? ''}`, errorDetail: detail, messages });
    }
  }

  /** The error's detail, with the line and column in the editor; also puts a squiggle there. */
  private locateError(document: vscode.TextDocument, error: unknown, failed: PlannedStatement, sent: string): QueryErrorDetail {
    const { detail, offset } = locateErrorDetail(document.getText(), errorDetailOf(error), failed, sent);
    if (offset !== undefined) this.diagnostics.report(document, offset, detail);
    return detail;
  }

  /** Saves a history entry. Best effort: a storage failure must never fail or relabel the run. */
  private async recordHistory(entry: Parameters<QueryHistory['record']>[0]): Promise<void> {
    try {
      await this.history?.record(entry);
    } catch (error) {
      log.warn(`Could not save query history: ${errorMessage(error)}`);
    }
  }
}
