import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import { guardStatements } from '../../query/guard';
import { queryTimeoutMs } from '../../query/runner';
import type { ScriptOptions, ScriptRunView, ScriptStatement } from '../../shared/scriptsProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import { pickOptions, pickTarget, type ScriptTarget } from './pickTarget';
import { runScript, type StatementOutcome } from './scriptRunner';
import { buildStatements, sortScriptFileNames, type StatementSource } from './scriptStatements';
import { ScriptsPanel } from './scriptsPanel';
import type { SqlSyntax } from '../../sql/sqlLexer';

interface ScriptRequest {
  readonly title: string;
  readonly uris: readonly vscode.Uri[];
  readonly target: ScriptTarget;
  readonly options: ScriptOptions;
}

/** Loaded statements of the current run, kept so the panel can jump to one. */
interface LoadedRun {
  readonly uris: readonly vscode.Uri[];
  readonly sources: readonly StatementSource[];
  readonly statements: readonly ScriptStatement[];
}

function basename(uri: vscode.Uri): string {
  return uri.path.split('/').pop() ?? uri.path;
}

/** Applies a runner outcome to the statement shown in the panel. */
function withOutcome(statement: ScriptStatement, outcome: StatementOutcome): ScriptStatement {
  return { ...statement, ...outcome };
}

/** Runs .sql files and folders, one run at a time, and drives the scripts panel. */
export class ScriptController {
  private abort: AbortController | undefined;
  private last: ScriptRequest | undefined;
  private loaded: LoadedRun | undefined;

  constructor(private readonly ctx: FeatureContext) {}

  /** Runs a .sql file: the given one (explorer/editor title), the active editor's, or one the user picks. */
  async runFile(uri?: vscode.Uri): Promise<void> {
    const file = uri instanceof vscode.Uri ? uri : await this.chooseFile();
    if (!file) return;
    await this.prepare(basename(file), [file]);
  }

  /** Runs every .sql file of a folder (not sub-folders) in name order. */
  async runFolder(uri?: vscode.Uri): Promise<void> {
    const folder = uri instanceof vscode.Uri ? uri : await this.chooseFolder();
    if (!folder) return;
    const entries = await vscode.workspace.fs.readDirectory(folder);
    const names = sortScriptFileNames(entries.filter(([, type]) => type === vscode.FileType.File).map(([name]) => name));
    if (names.length === 0) {
      void vscode.window.showInformationMessage(`There are no .sql files in ${basename(folder)}.`);
      return;
    }
    await this.prepare(`${basename(folder)}/ (${names.length} files)`, names.map((name) => vscode.Uri.joinPath(folder, name)));
  }

  /** Runs the last script again on the same connection with the same options. */
  async rerun(): Promise<void> {
    if (this.last) await this.execute(this.last);
  }

  stop(): void {
    this.abort?.abort();
  }

  async reveal(index: number): Promise<void> {
    const source = this.loaded?.sources[index];
    const uri = source ? this.loaded?.uris[source.fileIndex] : undefined;
    if (!source || !uri) return;
    const document = await vscode.workspace.openTextDocument(uri);
    const position = document.positionAt(source.offset);
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(position, position), viewColumn: vscode.ViewColumn.One });
  }

  private async chooseFile(): Promise<vscode.Uri | undefined> {
    const active = vscode.window.activeTextEditor?.document;
    if (active?.languageId === 'sql' && !active.isUntitled) return active.uri;
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { SQL: ['sql'] }, openLabel: 'Run Script' });
    return picked?.[0];
  }

  private async chooseFolder(): Promise<vscode.Uri | undefined> {
    const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, openLabel: 'Run Folder' });
    return picked?.[0];
  }

  /** The connection of an open editor for the file, offered first in the picker. */
  private preferredTarget(uri: vscode.Uri): ScriptTarget | undefined {
    const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    const connectionId = document ? this.ctx.editors.get(document) : undefined;
    return document && connectionId ? { connectionId, database: this.ctx.editors.database(document) } : undefined;
  }

  private async prepare(title: string, uris: readonly vscode.Uri[]): Promise<void> {
    if (this.abort) {
      void vscode.window.showWarningMessage('A script is already running. Stop it first.');
      return;
    }
    const target = await pickTarget(this.ctx, this.preferredTarget(uris[0]));
    if (!target) return;
    const options = await pickOptions(this.ctx.manager.config(target.connectionId).dialect);
    if (!options) return;
    await this.execute({ title, uris, target, options });
  }

  /** Reads the files (open editors win, so unsaved edits run) and splits them into statements. */
  private async load(uris: readonly vscode.Uri[], syntax: SqlSyntax): Promise<LoadedRun> {
    const files = await Promise.all(
      uris.map(async (uri) => ({ name: basename(uri), text: (await vscode.workspace.openTextDocument(uri)).getText() })),
    );
    return { uris, ...buildStatements(files, syntax) };
  }

  private async execute(request: ScriptRequest): Promise<void> {
    if (this.abort) {
      void vscode.window.showWarningMessage('A script is already running. Stop it first.');
      return;
    }
    const config = this.ctx.manager.config(request.target.connectionId);
    const loaded = await this.load(request.uris, config.dialect);
    if (loaded.statements.length === 0) {
      void vscode.window.showInformationMessage('The script has no SQL statements to run.');
      return;
    }
    const guard = await guardStatements(config, loaded.statements.map((s) => s.sql));
    if (!guard.run) {
      if (guard.error) void vscode.window.showWarningMessage('The script was not run.', { modal: true, detail: guard.error });
      return;
    }
    this.last = request;
    this.loaded = loaded;
    const view: ScriptRunView = {
      title: request.title,
      connectionName: config.name,
      database: effectiveDatabase(config, request.target.database),
      environment: config.environment,
      options: request.options,
      statements: loaded.statements,
      summary: null,
    };
    const panel = ScriptsPanel.show(this.ctx.extensionUri, {
      stop: () => this.stop(),
      rerun: () => this.rerun(),
      runFile: () => this.runFile(),
      runFolder: () => this.runFolder(),
      reveal: (index) => this.reveal(index),
    });
    panel.start(view);
    await this.runOn(request, view, panel);
  }

  /** Runs on the connection, in a session of its own when a transaction is used, and reports to the panel. */
  private async runOn(request: ScriptRequest, view: ScriptRunView, panel: ScriptsPanel): Promise<void> {
    const { connectionId, database } = request.target;
    const channel = request.options.transaction ? `script:${randomUUID()}` : undefined;
    const abort = new AbortController();
    this.abort = abort;
    let statements = view.statements;
    const update = (index: number, change: (s: ScriptStatement) => ScriptStatement) => {
      statements = statements.map((s) => (s.index === index ? change(s) : s));
      panel.updateStatement(statements[index]);
    };
    try {
      const adapter = await this.ctx.manager.adapter(connectionId, database, channel);
      log.info(`Running script "${request.title}" on "${view.connectionName}" (${statements.length} statements)`);
      const result = await runScript({
        adapter,
        statements: statements.map((s) => s.sql),
        options: request.options,
        signal: abort.signal,
        timeoutMs: queryTimeoutMs(),
        onStart: (index) => update(index, (s) => ({ ...s, status: 'running' })),
        onDone: (index, outcome) => update(index, (s) => withOutcome(s, outcome)),
      });
      log.info(`Script "${request.title}": ${result.summary.message}`);
      panel.finish(result.summary);
    } catch (error) {
      log.warn(`Script "${request.title}" could not run: ${errorMessage(error)}`);
      panel.finish({ phase: 'failed', succeeded: 0, failed: 0, skipped: statements.length, durationMs: 0, committed: null, message: `Could not run the script: ${errorMessage(error)}` });
    } finally {
      this.abort = undefined;
      if (channel) await this.ctx.manager.closeChannel(connectionId, database, channel);
    }
  }
}
