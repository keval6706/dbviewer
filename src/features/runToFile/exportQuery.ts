/** Writes the whole result of one statement to a file the user picks, with progress and Cancel. */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { QueryCancelledError } from '../../adapters/queryControl';
import type { DatabaseAdapter } from '../../adapters/types';
import type { CellValue, Dialect } from '../../shared/types';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import { exportFormatFromPath, exportFormats, type ExportFormat } from './formats';
import { writeQueryToParquet } from './writeParquet';
import { exportChannel, writeQueryToFile, type WriteOutcome } from './writeToFile';

/** Optional command argument, for scripts and tests: skips the format and file prompts. */
export interface RunToFileArgs {
  readonly path?: string;
  readonly format?: ExportFormat;
}

export interface ExportJob {
  readonly connectionId: string;
  readonly database?: string;
  /** The statement as written, for the history and the log. */
  readonly sql: string;
  /** The same with driver placeholders. Already checked: it may run on this connection. */
  readonly bound: { readonly sql: string; readonly params: readonly CellValue[] };
  readonly title?: string;
  /** Suggested file name, without extension. */
  readonly baseName: string;
  /** The SQL editor it comes from; in manual-commit mode the export runs in its transaction. */
  readonly document?: vscode.TextDocument;
}

interface Target {
  readonly filePath: string;
  readonly format: ExportFormat;
}

const MEGABYTE = 1e6;

/** Asks for the format, then where to save; undefined when the user cancels. */
async function pickTarget(args: RunToFileArgs, dialect: Dialect, baseName: string): Promise<Target | undefined> {
  if (args.path) {
    return { filePath: args.path, format: args.format ?? exportFormatFromPath(args.path) ?? 'csv' };
  }
  const picked = await vscode.window.showQuickPick(
    exportFormats(dialect).map((info) => ({ label: info.label, description: `.${info.extension}`, info })),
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

async function writeTarget(adapter: DatabaseAdapter, job: ExportJob, target: Target, signal: AbortSignal, report: (message: string) => void): Promise<WriteOutcome> {
  const { sql, params } = job.bound;
  const { filePath, format } = target;
  if (await adapter.readsFile?.(sql, params, filePath)) {
    throw new Error('The query reads this file, so it cannot be replaced with the result. Choose another name.');
  }
  if (format === 'parquet') {
    return writeQueryToParquet(adapter, { sql, params, filePath, signal, onProgress: (bytes) => report(`${(bytes / MEGABYTE).toFixed(1)} MB written`) });
  }
  return writeQueryToFile(adapter, {
    sql,
    params,
    filePath,
    format,
    sheetName: job.title ?? 'Result',
    signal,
    onProgress: (rows) => report(`${rows.toLocaleString()} rows written`),
  });
}

export async function exportQuery(ctx: FeatureContext, job: ExportJob, args: RunToFileArgs = {}): Promise<void> {
  const { connectionId, database, document, sql } = job;
  const config = ctx.manager.config(connectionId);
  const target = await pickTarget(args, config.dialect, job.baseName);
  if (!target) return;

  const manual = document !== undefined && ctx.transactions.isManual(document);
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
          return await writeTarget(adapter, job, target, controller.signal, (message) => progress.report({ message }));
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
    if (target.format === 'xlsx') await vscode.env.openExternal(uri);
    else await vscode.commands.executeCommand('vscode.open', uri);
  });
}

