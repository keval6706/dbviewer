import * as vscode from 'vscode';
import { splitStatements, statementAt } from '../../sql/splitStatements';
import type { FeatureContext } from '../context';
import { executeExplain } from './explainRunner';
import { cleanStatement, isExplainStatement } from './explainSql';
import { PlanPanel } from './planPanel';
import type { SqlSyntax } from '../../sql/sqlLexer';

/** The selection, or the statement under the cursor; exactly one statement. */
function statementToExplain(editor: vscode.TextEditor, syntax: SqlSyntax): string | { readonly error: string } {
  const document = editor.document;
  const spans = editor.selection.isEmpty
    ? [statementAt(splitStatements(document.getText(), syntax), document.offsetAt(editor.selection.active))].filter((s) => s !== undefined)
    : splitStatements(document.getText(editor.selection), syntax);
  if (spans.length === 0) return { error: 'Put the cursor in a statement, or select one, to explain it.' };
  if (spans.length > 1) return { error: 'Select a single statement to explain; the selection holds several.' };
  return cleanStatement(spans[0].text);
}

async function explain(ctx: FeatureContext, analyze: boolean): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'sql') {
    void vscode.window.showInformationMessage('Open a SQL editor and put the cursor in a statement to explain it.');
    return;
  }
  const connectionId = await ctx.editors.resolve(editor.document);
  if (!connectionId) return;
  const config = ctx.manager.config(connectionId);
  const sql = statementToExplain(editor, config.dialect);
  if (typeof sql !== 'string') {
    void vscode.window.showInformationMessage(sql.error);
    return;
  }
  if (isExplainStatement(sql, config.dialect)) {
    void vscode.window.showInformationMessage('This statement is already an EXPLAIN. Run it, or remove the EXPLAIN to see the plan here.');
    return;
  }
  const title = editor.document.isUntitled ? config.name : vscode.workspace.asRelativePath(editor.document.uri);
  const panel = PlanPanel.for(ctx.extensionUri, editor.document.uri, title, (request, signal) => executeExplain(ctx.manager, request, signal));
  await panel.run({ connectionId, database: ctx.editors.database(editor.document), sql, analyze, title });
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.explainStatement', () => explain(ctx, false)),
    ctx.command('dataStudio.explainAnalyzeStatement', () => explain(ctx, true)),
  ];
}
