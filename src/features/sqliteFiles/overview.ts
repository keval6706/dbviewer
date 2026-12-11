import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../../adapters/types';
import type {
  RowCount,
  SqliteFileHostMessage,
  SqliteFileWebviewMessage,
  SqliteObjectEntry,
  SqliteOverviewState,
} from '../../shared/sqliteFileProtocol';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { connectionForFile } from './connection';
import { describeOpenError } from './errors';
import { notDatabaseMessage } from './fileCheck';
import { probeFile, type FileProbe } from './probe';
import { countRows } from './counts';

/** What the e2e tests can see of an open overview. */
export interface SqliteOverviewStatus {
  readonly path: string;
  readonly phase: SqliteOverviewState['phase'];
  readonly connectionId: string | undefined;
  readonly objects: readonly string[];
  /** Row counts finished so far (done, skipped or failed). */
  readonly counted: number;
}

const NOT_LOCAL = 'Data Studio can only open SQLite databases stored as local files.';

/** One custom-editor tab showing a SQLite file: its details and tables, with shortcuts to work on them. */
export class SqliteFileOverview {
  private static readonly open = new Set<SqliteFileOverview>();
  private readonly post: (message: SqliteFileHostMessage) => void;
  private readonly disposables: vscode.Disposable[] = [];
  private state: SqliteOverviewState;
  private counts: ReadonlyMap<string, RowCount> = new Map();
  private connectionId: string | undefined;
  /** Modification time of the file when the overview last read it, to notice outside changes. */
  private loadedMtimeMs: number | undefined;
  private generation = 0;
  private disposed = false;

  static attach(ctx: FeatureContext, panel: vscode.WebviewPanel, uri: vscode.Uri): void {
    SqliteFileOverview.open.add(new SqliteFileOverview(ctx, panel, uri));
  }

  static status(): SqliteOverviewStatus[] {
    return [...SqliteFileOverview.open].map((o) => o.status());
  }

  private constructor(
    private readonly ctx: FeatureContext,
    panel: vscode.WebviewPanel,
    private readonly uri: vscode.Uri,
  ) {
    const { enableScripts, localResourceRoots } = webviewOptions(ctx.extensionUri);
    panel.webview.options = { enableScripts, localResourceRoots };
    panel.iconPath = new vscode.ThemeIcon('database');
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'sqliteFile');
    this.state = { phase: 'loading', fileName: basename(uri.path) };
    const binding = bindFeaturePanel<SqliteFileWebviewMessage, SqliteFileHostMessage>(panel, (m) => this.handle(m));
    this.post = binding.post;
    this.disposables.push(binding.disposable);
    panel.onDidDispose(() => this.dispose());
    void this.load();
  }

  private status(): SqliteOverviewStatus {
    const objects = this.state.phase === 'ready' ? this.state.objects.map((o) => o.name) : [];
    return { path: this.uri.fsPath, phase: this.state.phase, connectionId: this.connectionId, objects, counted: this.counts.size };
  }

  /** The editor closes; the connection stays open for other panels, like every other Data Studio tab. */
  private dispose(): void {
    this.disposed = true;
    this.generation += 1;
    SqliteFileOverview.open.delete(this);
    this.disposables.forEach((d) => d.dispose());
  }

  private show(state: SqliteOverviewState): void {
    this.state = state;
    this.post({ type: 'state', state });
  }

  private async handle(message: SqliteFileWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.post({ type: 'state', state: this.state });
        for (const [name, count] of this.counts) this.post({ type: 'count', name, count });
        return;
      case 'refresh':
        return this.load();
      case 'openAsText':
        await vscode.commands.executeCommand('vscode.openWith', this.uri, 'default');
        return;
      default:
        return this.act(message);
    }
  }

  /** Actions that need the connection; names from the webview must be objects the overview listed. */
  private async act(message: SqliteFileWebviewMessage): Promise<void> {
    const connectionId = this.connectionId;
    if (!connectionId || this.state.phase !== 'ready') return;
    const object = 'name' in message && typeof message.name === 'string' ? this.find(message.name) : undefined;
    const table = object ? { schema: 'main', name: object.name } : undefined;
    switch (message.type) {
      case 'openObject':
        if (object) await vscode.commands.executeCommand('dataStudio.openTable', { type: 'table', scope: { connectionId }, table, kind: object.kind });
        return;
      case 'newQuery':
        await vscode.commands.executeCommand('dataStudio.newQuery', table ? { connectionId, table } : { connectionId });
        return;
      case 'erDiagram':
        await vscode.commands.executeCommand('dataStudio.showErDiagram', { type: 'schema', schema: 'main', scope: { connectionId } });
        return;
      case 'showInConnections':
        await this.ctx.revealConnection(connectionId);
        return;
    }
  }

  private find(name: string): SqliteObjectEntry | undefined {
    return this.state.phase === 'ready' ? this.state.objects.find((o) => o.name === name) : undefined;
  }

  private async load(): Promise<void> {
    const generation = ++this.generation;
    const fileName = basename(this.uri.path);
    const current = () => !this.disposed && generation === this.generation;
    if (this.uri.scheme !== 'file') {
      this.show({ phase: 'error', fileName, message: NOT_LOCAL, detail: `This file is on "${this.uri.scheme}".` });
      return;
    }
    this.counts = new Map();
    this.show({ phase: 'loading', fileName });
    try {
      const probe = await probeFile(this.uri.fsPath);
      if (!current()) return;
      if (probe.kind !== 'sqlite') {
        this.show({ phase: 'notDatabase', fileName, message: notDatabaseMessage(probe.kind) });
        return;
      }
      const adapter = await this.connect(probe);
      if (!current()) return;
      await this.showDatabase(adapter, probe, generation);
    } catch (error) {
      if (!current()) return;
      const failure = describeOpenError(error);
      log.warn(`Opening ${this.uri.fsPath} failed: ${failure.detail}`);
      this.show({ phase: 'error', fileName, ...failure });
    }
  }

  /** Finds or creates the connection and opens it, re-reading the file if it changed since the last load. */
  private async connect(probe: FileProbe): Promise<DatabaseAdapter> {
    const { config, created } = await connectionForFile(this.ctx.store, this.uri.fsPath);
    this.connectionId = config.id;
    if (created) {
      log.info(`Created the connection "${config.name}" for ${config.filePath}`);
      this.ctx.refreshExplorer();
    }
    const changed = this.loadedMtimeMs !== undefined && this.loadedMtimeMs !== probe.mtimeMs;
    if (changed && this.ctx.manager.isConnected(config.id)) {
      // Only the main session is reloaded; sessions holding a transaction open are left alone.
      await this.ctx.manager.closeChannel(config.id, undefined, '');
    }
    this.loadedMtimeMs = probe.mtimeMs;
    try {
      return await this.ctx.manager.adapter(config.id);
    } catch (error) {
      if (created) {
        // Do not leave a connection behind for a file that turned out to be unreadable.
        this.connectionId = undefined;
        await this.ctx.store.remove(config.id);
        this.ctx.refreshExplorer();
      }
      throw error;
    }
  }

  private async showDatabase(adapter: DatabaseAdapter, probe: FileProbe, generation: number): Promise<void> {
    const config = this.ctx.manager.config(this.connectionId ?? '');
    const tables = await adapter.listTables('main');
    const objects: SqliteObjectEntry[] = tables.map((t) => ({ name: t.name, kind: t.kind === 'view' ? 'view' : 'table' }));
    const sqliteVersion = probe.header?.sqliteVersion || (await engineVersion(adapter));
    if (this.disposed || generation !== this.generation) return;
    this.show({
      phase: 'ready',
      objects,
      file: {
        fileName: basename(this.uri.fsPath),
        path: this.uri.fsPath,
        sizeBytes: probe.sizeBytes,
        sqliteVersion,
        connectionName: config.name,
        unsaved: this.ctx.store.isUnsaved(config.id),
        readOnly: config.readOnly,
      },
    });
    await countRows(adapter, objects, {
      cancelled: () => this.disposed || generation !== this.generation,
      onCount: (name, count) => {
        this.counts = new Map([...this.counts, [name, count]]);
        this.post({ type: 'count', name, count });
      },
    });
  }
}

async function engineVersion(adapter: DatabaseAdapter): Promise<string> {
  const result = await adapter.query('SELECT sqlite_version()', [], { maxRows: 1 }).catch(() => undefined);
  return String(result?.rows[0]?.[0] ?? '');
}
