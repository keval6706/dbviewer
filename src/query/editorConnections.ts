import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';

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
    const id = this.mapping()[document.uri.toString()];
    return id && this.manager.store.get(id) ? id : undefined;
  }

  async set(document: vscode.TextDocument, connectionId: string): Promise<void> {
    await this.state.update(STATE_KEY, { ...this.mapping(), [document.uri.toString()]: connectionId });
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
    await this.set(document, picked.id);
    return picked.id;
  }

  private mapping(): Record<string, string> {
    return this.state.get<Record<string, string>>(STATE_KEY, {});
  }

  private updateStatus(): void {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || document.languageId !== 'sql') {
      this.statusItem.hide();
      return;
    }
    const id = this.get(document);
    const config = id ? this.manager.store.get(id) : undefined;
    this.statusItem.text = config ? `$(database) ${config.name}` : '$(database) Select connection';
    this.statusItem.tooltip = 'Data Studio: connection used to run this file';
    this.statusItem.show();
  }
}
