/** What the SQLite and the DuckDB file editors share: the tab, its connection, and the list of tables. */
import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../../adapters/types';
import type { FileDialect } from '../../shared/dialects';
import type {
  FileDetails,
  FileObjectEntry,
  FileOverviewHostMessage,
  FileOverviewState,
  FileOverviewWebviewMessage,
  OtherEditor,
  RowCount,
} from '../../shared/fileOverviewProtocol';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { connectionForFile } from './connection';
import { countRows } from './counts';

/** View types of the custom editors contributed in package.json. */
export const FILE_VIEW_TYPES: Readonly<Record<OtherEditor, string>> = { sqlite: 'dataStudio.sqliteFile', duckdb: 'dataStudio.duckdbFile' };

/** What the e2e tests can see of an open overview. */
export interface FileOverviewStatus {
  readonly path: string;
  readonly phase: FileOverviewState['phase'];
  readonly connectionId: string | undefined;
  readonly objects: readonly string[];
  /** Row counts finished so far (done, skipped or failed). */
  readonly counted: number;
  readonly state: FileOverviewState;
  /** Handles a message as if the page had sent it. */
  readonly send: (message: FileOverviewWebviewMessage) => Promise<void>;
}

/** Facts about the file from before a connection is opened. */
export interface OpenedFile {
  readonly sizeBytes: number;
  /** Changes when a connection opened earlier no longer shows what is in the file. */
  readonly contentKey: string;
  /** For a new connection, when the file cannot be written anyway. */
  readonly readOnly?: boolean;
}

/** A page about one opened file, replaced by the next load (Refresh) or ended by closing the tab. */
export abstract class FileOverview {
  protected state: FileOverviewState;
  protected connectionId: string | undefined;
  private readonly post: (message: FileOverviewHostMessage) => void;
  private readonly disposables: vscode.Disposable[] = [];
  private counts: ReadonlyMap<string, RowCount> = new Map();
  /** The file's contentKey when the page last read it, to notice outside changes. */
  private loadedKey: string | undefined;
  private generation = 0;
  private disposed = false;

  protected constructor(
    protected readonly ctx: FeatureContext,
    panel: vscode.WebviewPanel,
    protected readonly uri: vscode.Uri,
    private readonly dialect: FileDialect,
  ) {
    const { enableScripts, localResourceRoots } = webviewOptions(ctx.extensionUri);
    panel.webview.options = { enableScripts, localResourceRoots };
    panel.iconPath = new vscode.ThemeIcon('database');
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'fileOverview');
    this.state = { phase: 'loading', fileName: this.fileName };
    const binding = bindFeaturePanel<FileOverviewWebviewMessage, FileOverviewHostMessage>(panel, (m) => this.handle(m));
    this.post = binding.post;
    this.disposables.push(binding.disposable);
    panel.onDidDispose(() => this.dispose());
  }

  /** Reads the file and shows it; `current()` turns false when a newer load or the close of the tab replaces it. */
  protected abstract loadFile(current: () => boolean): Promise<void>;
  /** Explains an error thrown by loadFile. */
  protected abstract describe(error: unknown): { readonly message: string; readonly detail: string };
  /** Actions only some files have. */
  protected abstract actOther(message: FileOverviewWebviewMessage): Promise<void>;

  protected get fileName(): string {
    return basename(this.uri.path);
  }

  status(): FileOverviewStatus {
    const objects = this.state.phase === 'ready' ? this.state.objects.map((o) => o.name) : [];
    return {
      path: this.uri.fsPath,
      phase: this.state.phase,
      connectionId: this.connectionId,
      objects,
      counted: this.counts.size,
      state: this.state,
      send: (message) => this.handle(message),
    };
  }

  /** The editor closes; the connection stays open for other panels, like every other Data Studio tab. */
  protected dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.disposables.forEach((d) => d.dispose());
  }

  protected show(state: FileOverviewState): void {
    this.state = state;
    this.post({ type: 'state', state });
  }

  async load(): Promise<void> {
    const generation = ++this.generation;
    const { fileName } = this;
    const current = () => !this.disposed && generation === this.generation;
    if (this.uri.scheme !== 'file') {
      this.show({ phase: 'error', fileName, message: 'Data Studio can only open files stored on this computer.', detail: `This file is on "${this.uri.scheme}".` });
      return;
    }
    this.counts = new Map();
    this.show({ phase: 'loading', fileName });
    try {
      await this.loadFile(current);
    } catch (error) {
      if (!current()) return;
      const failure = this.describe(error);
      log.warn(`Opening ${this.uri.fsPath} failed: ${failure.detail}`);
      this.show({ phase: 'error', fileName, ...failure });
    }
  }

  private async handle(message: FileOverviewWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.post({ type: 'state', state: this.state });
        for (const [id, count] of this.counts) this.post({ type: 'count', id, count });
        return;
      case 'refresh':
        return this.load();
      case 'openAsText':
        await vscode.commands.executeCommand('vscode.openWith', this.uri, 'default');
        return;
      case 'openWithOther':
        if (this.state.phase === 'notDatabase' && this.state.other) {
          await vscode.commands.executeCommand('vscode.openWith', this.uri, FILE_VIEW_TYPES[this.state.other]);
        }
        return;
      case 'openObject':
      case 'newQuery':
      case 'erDiagram':
      case 'showInConnections':
        return this.state.phase === 'ready' ? this.actOnDatabase(message) : this.actOther(message);
      default:
        return this.actOther(message);
    }
  }

  /** Actions on a database; ids from the webview must be objects the overview listed. */
  private async actOnDatabase(message: FileOverviewWebviewMessage): Promise<void> {
    const { connectionId } = this;
    if (!connectionId || this.state.phase !== 'ready') return;
    const id = 'id' in message ? message.id : undefined;
    const object = id === undefined ? undefined : this.state.objects.find((o) => o.id === id);
    switch (message.type) {
      case 'openObject':
        if (object) await this.openTable(connectionId, object);
        return;
      case 'newQuery':
        await this.newQuery(connectionId, object);
        return;
      case 'erDiagram':
        await vscode.commands.executeCommand('dataStudio.showErDiagram', { type: 'schema', schema: 'main', scope: { connectionId } });
        return;
      case 'showInConnections':
        await this.ctx.revealConnection(connectionId);
        return;
    }
  }

  protected async openTable(connectionId: string, { schema, name, kind }: Omit<FileObjectEntry, 'id'>): Promise<void> {
    await vscode.commands.executeCommand('dataStudio.openTable', { type: 'table', scope: { connectionId }, table: { schema, name }, kind });
  }

  protected async newQuery(connectionId: string, object?: Omit<FileObjectEntry, 'id'>): Promise<void> {
    const table = object && { schema: object.schema, name: object.name };
    await vscode.commands.executeCommand('dataStudio.newQuery', table ? { connectionId, table } : { connectionId });
  }

  /** Finds or creates the connection and opens it, re-reading the file if it changed since the last load. */
  protected async connect(file: OpenedFile): Promise<DatabaseAdapter> {
    const { config, created } = await connectionForFile(this.ctx.store, { dialect: this.dialect, path: this.uri.fsPath, readOnly: file.readOnly });
    this.connectionId = config.id;
    if (created) {
      log.info(`Created the connection "${config.name}" for ${config.filePath}`);
      this.ctx.refreshExplorer();
    }
    const changed = this.loadedKey !== undefined && this.loadedKey !== file.contentKey;
    if (changed && this.ctx.manager.isConnected(config.id)) {
      // Only the main session is reloaded; sessions holding a transaction open are left alone.
      await this.ctx.manager.closeChannel(config.id, undefined, '');
    }
    this.loadedKey = file.contentKey;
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

  protected details(sizeBytes: number, engine: string): FileDetails {
    const config = this.ctx.manager.config(this.connectionId ?? '');
    return {
      fileName: basename(this.uri.fsPath),
      path: this.uri.fsPath,
      sizeBytes,
      engine,
      connectionName: config.name,
      unsaved: this.ctx.store.isUnsaved(config.id),
      readOnly: config.readOnly,
    };
  }

  /** Shows the tables and views at once, then counts their rows in the background. */
  protected async showObjects(adapter: DatabaseAdapter, file: FileDetails, objects: readonly FileObjectEntry[], current: () => boolean): Promise<void> {
    this.show({ phase: 'ready', objects, file });
    await countRows(adapter, objects, {
      cancelled: () => !current(),
      onCount: (id, count) => {
        this.counts = new Map([...this.counts, [id, count]]);
        this.post({ type: 'count', id, count });
      },
    });
  }
}
