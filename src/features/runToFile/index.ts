import * as path from 'node:path';
import * as vscode from 'vscode';
import { guardStatements } from '../../query/guard';
import { statementForEditor } from '../../query/runner';
import type { FeatureContext } from '../context';
import { exportQuery, type RunToFileArgs } from './exportQuery';
import { exportFormatOf } from './formats';

function argsOf(arg: unknown): RunToFileArgs {
  if (typeof arg !== 'object' || arg === null) return {};
  const raw = arg as Readonly<Record<string, unknown>>;
  const format = exportFormatOf(raw.format);
  return { ...(typeof raw.path === 'string' && raw.path ? { path: raw.path } : {}), ...(format ? { format } : {}) };
}

async function runToFile(ctx: FeatureContext, arg: unknown): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'sql') {
    void vscode.window.showInformationMessage('Open a SQL editor and put the cursor in a statement to run it to a file.');
    return;
  }
  const document = editor.document;
  const connectionId = await ctx.editors.resolve(document);
  if (!connectionId) return;
  const config = ctx.manager.config(connectionId);
  const statements = statementForEditor(editor, config.dialect === 'mysql');
  if (statements.length !== 1) {
    void vscode.window.showInformationMessage(
      statements.length === 0 ? 'Put the cursor in a statement, or select one, to run it to a file.' : 'Select a single statement to run to a file; the selection holds several.',
    );
    return;
  }
  const [{ sql, title }] = statements;
  const blocked = ctx.transactions.blockedStatement(document, [sql]);
  if (blocked) {
    void vscode.window.showErrorMessage(blocked);
    return;
  }
  const guard = await guardStatements(config, [sql]);
  if (!guard.run) {
    if (guard.error) void vscode.window.showErrorMessage(guard.error);
    return;
  }
  const [bound] = (await ctx.runner.bindStatements([sql], config.dialect)) ?? [];
  if (!bound) return;
  await exportQuery(
    ctx,
    {
      connectionId,
      database: ctx.editors.database(document),
      sql,
      bound,
      title,
      baseName: title ?? (document.isUntitled ? config.name : path.parse(document.fileName).name),
      document,
    },
    argsOf(arg),
  );
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [ctx.command('dataStudio.runQueryToFile', (arg?: unknown) => runToFile(ctx, arg))];
}
