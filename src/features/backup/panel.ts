import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import type { BackupHostMessage, BackupMode, BackupWebviewMessage, PathPurpose } from '../../shared/backupProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import type { AdminTarget } from '../monitor/target';
import { confirmRestore } from './confirm';
import { runBackup, runRestore, type JobDeps, type JobResult } from './jobs';
import { checkTools, toolPaths } from './tools';
import { parseBackupRequest, parseRestoreRequest } from './validate';

const FLUSH_MS = 150;

/** Backup & Restore tab for one connection. Runs at most one tool at a time. */
export class BackupPanel {
  private static readonly open = new Map<string, BackupPanel>();
  private readonly post: (message: BackupHostMessage) => void;
  private readonly disposables: vscode.Disposable[] = [];
  private databases: readonly string[] = [];
  private running: AbortController | undefined;
  private pending: string[] = [];
  private flushTimer: NodeJS.Timeout | undefined;
  private lastResultPath = '';

  static show(ctx: FeatureContext, target: AdminTarget, mode: BackupMode): void {
    const config = ctx.manager.config(target.connectionId);
    const database = effectiveDatabase(config, target.database) || config.database;
    const existing = BackupPanel.open.get(target.connectionId);
    if (existing) {
      existing.panel.reveal();
      void existing.sendInit(mode, database);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.backup',
      `Backup & Restore: ${config.name}`,
      vscode.ViewColumn.Active,
      webviewOptions(ctx.extensionUri),
    );
    panel.iconPath = new vscode.ThemeIcon('archive');
    BackupPanel.open.set(target.connectionId, new BackupPanel(ctx, panel, target.connectionId, mode, database));
  }

  private constructor(
    private readonly ctx: FeatureContext,
    private readonly panel: vscode.WebviewPanel,
    private readonly connectionId: string,
    private mode: BackupMode,
    private database: string,
  ) {
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'backup');
    const binding = bindFeaturePanel<BackupWebviewMessage, BackupHostMessage>(panel, (m) => this.handle(m));
    this.post = binding.post;
    this.disposables.push(binding.disposable);
    panel.onDidDispose(() => {
      BackupPanel.open.delete(connectionId);
      this.running?.abort();
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.disposables.forEach((d) => d.dispose());
    });
  }

  private config(): ConnectionConfig {
    return this.ctx.manager.config(this.connectionId);
  }

  private async handle(message: BackupWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.sendInit(this.mode, this.database);
      case 'loadCatalog':
        return this.sendCatalog(message.database);
      case 'pickPath':
        return this.pickPath(message.purpose, message.directory === true, String(message.suggestedName ?? ''));
      case 'backup':
        return this.startBackup(message.request);
      case 'restore':
        return this.startRestore(message.request);
      case 'cancel':
        this.running?.abort();
        return;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', 'dataStudio.backup');
        return;
      case 'reveal':
        // Only the path this panel just produced, never an arbitrary one from the webview.
        if (this.lastResultPath && message.path === this.lastResultPath) {
          await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(this.lastResultPath));
        }
        return;
    }
  }

  private async listDatabases(config: ConnectionConfig): Promise<string[]> {
    if (config.dialect === 'sqlite') return [];
    try {
      const adapter = await this.ctx.manager.adapter(this.connectionId, this.database || undefined);
      return config.dialect === 'postgres' ? await adapter.listDatabases() : await adapter.listSchemas();
    } catch (error) {
      log.warn(`Backup: listing databases of "${config.name}" failed: ${errorMessage(error)}`);
      return [];
    }
  }

  private async catalog(database: string): Promise<{ schemas: string[]; tables: string[] }> {
    const config = this.config();
    if (config.dialect === 'sqlite' || !database) return { schemas: [], tables: [] };
    try {
      if (config.dialect === 'postgres') {
        const adapter = await this.ctx.manager.adapter(this.connectionId, database);
        return { schemas: await adapter.listSchemas(), tables: [] };
      }
      const adapter = await this.ctx.manager.adapter(this.connectionId);
      return { schemas: [], tables: (await adapter.listTables(database)).filter((t) => t.kind === 'table').map((t) => t.name) };
    } catch (error) {
      log.warn(`Backup: reading the catalog of "${database}" failed: ${errorMessage(error)}`);
      return { schemas: [], tables: [] };
    }
  }

  private async sendInit(mode: BackupMode, database: string): Promise<void> {
    this.mode = mode;
    this.database = database;
    const config = this.config();
    const listed = await this.listDatabases(config);
    this.databases = database && !listed.includes(database) ? [database, ...listed] : listed;
    const [tools, catalog] = await Promise.all([checkTools(config.dialect), this.catalog(database)]);
    this.post({
      type: 'init',
      mode,
      dialect: config.dialect,
      connectionName: config.name,
      environment: config.environment,
      readOnly: config.readOnly,
      database: config.dialect === 'sqlite' ? config.filePath : database,
      databases: this.databases,
      ...catalog,
      tools,
    });
  }

  private async sendCatalog(database: unknown): Promise<void> {
    if (typeof database !== 'string' || !this.databases.includes(database)) return;
    this.post({ type: 'catalog', database, ...(await this.catalog(database)) });
  }

  private defaultFolder(): vscode.Uri {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const config = this.config();
    if (config.dialect === 'sqlite') return vscode.Uri.file(dirname(config.filePath));
    return folder ?? vscode.Uri.file(homedir());
  }

  private async pickPath(purpose: PathPurpose, directory: boolean, suggestedName: string): Promise<void> {
    let uri: vscode.Uri | undefined;
    if (purpose === 'output' && !directory) {
      const name = basename(suggestedName.replace(/[\\/]/g, '_')) || 'backup';
      uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(join(this.defaultFolder().fsPath, name)), title: 'Save backup as' });
    } else {
      const picked = await vscode.window.showOpenDialog({
        defaultUri: this.defaultFolder(),
        canSelectFiles: !directory,
        canSelectFolders: directory,
        canSelectMany: false,
        title: purpose === 'output' ? 'Choose an empty or new folder for the backup' : 'Choose the backup to restore',
        openLabel: purpose === 'output' ? 'Use Folder' : 'Restore From',
      });
      uri = picked?.[0];
    }
    if (uri) this.post({ type: 'pickedPath', purpose, path: uri.fsPath });
  }

  private checkDatabase(database: string): void {
    if (this.config().dialect !== 'sqlite' && !this.databases.includes(database)) {
      throw new Error(`Unknown database "${database}".`);
    }
  }

  private async startBackup(raw: unknown): Promise<void> {
    if (this.running) return this.post({ type: 'rejected', message: 'A backup or restore is already running.' });
    const config = this.config();
    try {
      const request = parseBackupRequest(raw, config.dialect);
      this.checkDatabase(request.database);
      await this.run('backup', request.outputPath, (deps) => runBackup(config, request, deps));
    } catch (error) {
      this.post({ type: 'rejected', message: errorMessage(error) });
    }
  }

  private async startRestore(raw: unknown): Promise<void> {
    if (this.running) return this.post({ type: 'rejected', message: 'A backup or restore is already running.' });
    const config = this.config();
    if (config.readOnly) {
      return this.post({ type: 'rejected', message: 'This connection is read-only, so restoring into it is turned off.' });
    }
    try {
      const request = parseRestoreRequest(raw);
      this.checkDatabase(request.database);
      if (!(await confirmRestore(config, request.database, request.inputPath))) {
        const message = 'Restore cancelled; nothing was changed.';
        return this.post({ type: 'finished', mode: 'restore', ok: false, cancelled: true, exitCode: null, message, path: '' });
      }
      if (config.dialect === 'sqlite') {
        // The in-memory copy would otherwise be written back over the restored file.
        await this.ctx.manager.disconnect(this.connectionId);
      }
      await this.run('restore', request.inputPath, (deps) => runRestore(config, request, deps));
      this.ctx.refreshExplorer();
    } catch (error) {
      this.post({ type: 'rejected', message: errorMessage(error) });
    }
  }

  private async run(mode: BackupMode, path: string, job: (deps: JobDeps) => Promise<JobResult>): Promise<void> {
    const controller = new AbortController();
    this.running = controller;
    const config = this.config();
    try {
      const deps: JobDeps = {
        tools: toolPaths(),
        secrets: await this.ctx.store.getSecrets(this.connectionId),
        verifyHost: this.ctx.manager.verifyHost,
        signal: controller.signal,
        onStart: (commandLine) => this.post({ type: 'started', mode, commandLine }),
        onLines: (lines) => this.queueLines(lines),
      };
      const result = await job(deps).catch((error: unknown): JobResult => ({ ok: false, cancelled: false, exitCode: null, message: errorMessage(error), path }));
      this.flushLines();
      this.lastResultPath = result.ok ? result.path : '';
      log.info(`${mode === 'backup' ? 'Backup' : 'Restore'} of "${config.name}": ${result.ok ? 'finished' : result.message}`);
      this.post({ type: 'finished', mode, ...result });
    } finally {
      this.running = undefined;
    }
  }

  /** Batches tool output so a chatty restore does not flood the webview with one message per line. */
  private queueLines(lines: readonly string[]): void {
    this.pending.push(...lines);
    this.flushTimer ??= setTimeout(() => this.flushLines(), FLUSH_MS);
  }

  private flushLines(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (this.pending.length === 0) return;
    this.post({ type: 'output', lines: this.pending });
    this.pending = [];
  }
}
