import * as path from 'node:path';
import * as vscode from 'vscode';
import { QueryCancelledError } from '../../adapters/queryControl';
import type { DatabaseAdapter } from '../../adapters/types';
import { FILE_FORMATS, formatFromPath, type FileFormat } from '../../export/streamWriters';
import { guardStatements } from '../../query/guard';
import { statementForEditor } from '../../query/runner';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import { exportChannel, writeQueryToFile, type WriteOutcome } from './writeToFile';

/** Optional command argument, for scripts and tests: skips the format and file prompts. */
export interface RunToFileArgs {
  readonly path?: string;
  readonly format?: FileFormat;
}

interface Target {
  readonly filePath: string;
  readonly format: FileFormat;
}

function argsOf(arg: unknown): RunToFileArgs {
  if (typeof arg !== 'object' || arg === null) return {};
  const raw = arg as Readonly<Record<string, unknown>>;
  const format = FILE_FORMATS.find((info) => info.format === raw.format)?.format;
  return { ...(typeof raw.path === 'string' && raw.path ? { path: raw.path } : {}), ...(format ? { format } : {}) };
}

/** Asks for the format, then where to save; undefined when the user cancels. */
async function pickTarget(args: RunToFileArgs, baseName: string): Promise<Target | undefined> {
  if (args.path) {
    return { filePath: args.path, format: args.format ?? formatFromPath(args.path) ?? 'csv' };
  }
  const picked = await vscode.window.showQuickPick(
    FILE_FORMATS.map((info) => ({ label: info.label, description: `.${info.extension}`, info })),
    { placeHolder: 'Write every row of the result as…' },
  );
  if (!picked) return undefined;
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const fileName = `${baseName.replace(/[^\w.-]+/g, '_') || 'result'}.${picked.info.extension}`;
  const uri = await vscode.window.showSaveDialog({
    defaultUri: folder ? vscode.Uri.joinPath(folder, fileName) : undefined,
    filters: { [picked.info.label]: [picked.info.extension] },
    saveLabel: 'Run and Save',
  });
  return uri ? { filePath: uri.fsPath, format: picked.info.format } : undefined;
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
  const target = await pickTarget(argsOf(arg), title ?? (document.isUntitled ? config.name : path.parse(document.fileName).name));
  if (!target) return;

  const database = ctx.editors.database(document);
  const manual = ctx.transactions.isManual(document);
  // In manual-commit mode the export must see the editor's open transaction; otherwise a session of
  // its own keeps the shared one free (SQLite has no network session to spare, so it shares).
  const channel = manual || config.dialect === 'sqlite' ? undefined : exportChannel();
  const fileName = path.basename(target.filePath);
  try {
    const outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Running query to ${fileName}`, cancellable: true },
      async (progress, token) => {
        const controller = new AbortController();
        const cancel = token.onCancellationRequested(() => controller.abort());
        try {
          const adapter: DatabaseAdapter = manual
            ? await ctx.transactions.adapterFor(document, connectionId, database, sql, true)
            : await ctx.manager.adapter(connectionId, database, channel);
          log.trace(`Running to ${target.filePath} on "${config.name}": ${sql}`);
          return await writeQueryToFile(adapter, {
            sql: bound.sql,
            params: bound.params,
            filePath: target.filePath,
            format: target.format,
            sheetName: title ?? 'Result',
            signal: controller.signal,
            onProgress: (rows) => progress.report({ message: `${rows.toLocaleString()} rows written` }),
          });
        } finally {
          cancel.dispose();
        }
      },
    );
    if (manual) ctx.transactions.noteStatement(document, sql, true);
    await ctx.history.record({ sql, connectionId, database, result: { ...outcome.result, sql } }).catch((error: unknown) => log.warn(`Could not save query history: ${errorMessage(error)}`));
    report(outcome, target);
  } catch (error) {
    if (manual) ctx.transactions.noteStatement(document, sql, false);
    if (error instanceof QueryCancelledError) {
      void vscode.window.showInformationMessage(`Cancelled; ${fileName} was not written.`);
      return;
    }
    log.warn(`Run to file failed: ${errorMessage(error)}`);
    void vscode.window.showErrorMessage(`Could not write ${fileName}: ${errorMessage(error)}`);
  } finally {
    if (channel) await ctx.manager.closeChannel(connectionId, database, channel).catch(() => undefined);
  }
}

function report(outcome: WriteOutcome, target: Target): void {
  const message = `Wrote ${outcome.rows.toLocaleString()} rows to ${vscode.workspace.asRelativePath(target.filePath)}.`;
  log.info(message);
  void vscode.window.showInformationMessage(message, 'Open File').then(async (choice) => {
    if (choice !== 'Open File') return;
    const uri = vscode.Uri.file(target.filePath);
    // A workbook is binary: hand it to the system's spreadsheet app instead of a text editor.
    await (target.format === 'xlsx' ? vscode.env.openExternal(uri) : vscode.window.showTextDocument(uri));
  });
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [ctx.command('dataStudio.runQueryToFile', (arg?: unknown) => runToFile(ctx, arg))];
}
