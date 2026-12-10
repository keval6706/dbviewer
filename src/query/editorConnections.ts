import * as vscode from 'vscode';
import { effectiveDatabase, type ConnectionManager } from '../connections/manager';

interface Binding {
  readonly id: string;
  readonly database?: string;
}

const STATE_KEY = 'dataStudio.editorConnections.v1';

/** Remembers which connection each SQL document runs against, and shows it in the status bar. */
export class EditorConnections implements vscode.Disposable {
  private readonly statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly state: vscode.Memento,
    private readonly manager: ConnectionManager,
  ) {
    this.statusItem.command = 'dataStudio.selectConnection';
    this.disposables.push(
      this.statusItem,
      vscode.window.onDidChangeActiveTextEditor(() => this.updateStatus()),
      manager.onDidChange(() => this.updateStatus()),
    );
    this.updateStatus();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  get(document: vscode.TextDocument): string | undefined {
    const id = this.binding(document)?.id;
    return id && this.manager.store.get(id) ? id : undefined;
  }

  /** The PostgreSQL database the document runs against; undefined means the connection's default. */
  database(document: vscode.TextDocument): string | undefined {
    return this.get(document) ? this.binding(document)?.database : undefined;
  }

  async set(document: vscode.TextDocument, connectionId: string, database?: string): Promise<void> {
    const value: Binding = database ? { id: connectionId, database } : { id: connectionId };
    await this.state.update(STATE_KEY, { ...this.mapping(), [document.uri.toString()]: value });
    this.updateStatus();
  }

  /** The document's connection, asking the user to pick one when none is set. */
  async resolve(document: vscode.TextDocument): Promise<string | undefined> {
    return this.get(document) ?? this.pick(document);
  }

  async pick(document: vscode.TextDocument): Promise<string | undefined> {
    const connections = this.manager.store.list();
    if (connections.length === 0) {
      const choice = await vscode.window.showWarningMessage('Add a database connection first.', 'Add Connection');
      if (choice) {
        await vscode.commands.executeCommand('dataStudio.addConnection');
      }
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      connections.map((c) => ({ label: c.name, description: c.dialect, id: c.id })),
      { placeHolder: 'Run this SQL file against which connection?' },
    );
    if (!picked) {
      return undefined;
    }
    const database = await this.pickDatabase(picked.id);
    if (database === null) {
      return undefined;
    }
    await this.set(document, picked.id, database);
    return picked.id;
  }

  /** For PostgreSQL, asks which database on the server to use. Null when the user cancels. */
  private async pickDatabase(connectionId: string): Promise<string | undefined | null> {
    const config = this.manager.config(connectionId);
    if (config.dialect !== 'postgres') {
      return undefined;
    }
    const fallback = effectiveDatabase(config);
    const databases = await this.manager
      .adapter(connectionId)
      .then((adapter) => adapter.listDatabases())
      .catch(() => [fallback]);
    if (databases.length <= 1) {
      return databases[0] ?? fallback;
    }
    const picked = await vscode.window.showQuickPick(
      databases.map((name) => ({ label: name, description: name === fallback ? 'default' : undefined })),
      { placeHolder: `Which database on ${config.name}?` },
    );
    return picked ? picked.label : null;
  }

  private binding(document: vscode.TextDocument): Binding | undefined {
    const raw = this.mapping()[document.uri.toString()];
    // Version 0.1 stored a bare connection id.
    return typeof raw === 'string' ? { id: raw } : raw;
  }

  private mapping(): Record<string, string | Binding> {
    return this.state.get<Record<string, string | Binding>>(STATE_KEY, {});
  }

  private updateStatus(): void {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || document.languageId !== 'sql') {
      this.statusItem.hide();
      return;
    }
    const id = this.get(document);
    const config = id ? this.manager.store.get(id) : undefined;
    const database = config ? effectiveDatabase(config, this.database(document)) : '';
    const env = config && config.environment !== 'none' ? ` · ${config.environment.toUpperCase()}` : '';
    const lock = config?.readOnly ? ' $(lock)' : '';
    this.statusItem.text = config ? `$(database) ${config.name}${database ? ` / ${database}` : ''}${env}${lock}` : '$(database) Select connection';
    this.statusItem.backgroundColor =
      config?.environment === 'production'
        ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : config?.environment === 'staging'
          ? new vscode.ThemeColor('statusBarItem.warningBackground')
          : undefined;
    this.statusItem.tooltip = 'Data Studio: connection used to run this file';
    this.statusItem.show();
  }
}
