import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../adapters/types';
import type { ConnectionManager } from '../connections/manager';
import { log } from '../util/log';

interface ManualState {
  readonly connectionId: string;
  readonly database: string | undefined;
  open: boolean;
  statements: number;
}

const CONTEXT_MANUAL = 'dataStudio.manualCommit';
const CONTEXT_OPEN = 'dataStudio.transactionOpen';

/**
 * Manual-commit mode for SQL editors. Each editor in that mode gets its own database session, so
 * its open transaction never mixes with table tabs, autocomplete or other editors on the same
 * connection. Auto-commit (the default) runs every statement on the shared session.
 */
export class TransactionManager implements vscode.Disposable {
  private readonly manual = new Map<string, ManualState>();
  private readonly statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly manager: ConnectionManager) {
    this.statusItem.command = 'dataStudio.transactionMenu';
    this.disposables.push(
      this.statusItem,
      vscode.window.onDidChangeActiveTextEditor(() => this.update()),
      vscode.workspace.onDidCloseTextDocument((document) => void this.onClosed(document)),
    );
    this.update();
  }

  dispose(): void {
    for (const [uri, state] of this.manual) {
      void this.manager.closeChannel(state.connectionId, state.database, channel(uri));
    }
    this.disposables.forEach((d) => d.dispose());
  }

  isManual(document: vscode.TextDocument): boolean {
    return this.manual.has(document.uri.toString());
  }

  /**
   * The adapter a statement from this editor runs on. In manual mode it starts a transaction on
   * the editor's own session first, if none is open.
   */
  async adapterFor(document: vscode.TextDocument, connectionId: string, database: string | undefined): Promise<DatabaseAdapter> {
    const key = document.uri.toString();
    const state = this.manual.get(key);
    if (!state) {
      return this.manager.adapter(connectionId, database);
    }
    if (state.connectionId !== connectionId || state.database !== database) {
      throw new Error('This editor switched connection while a transaction was open. Commit or roll back first.');
    }
    if (state.open && !this.manager.isChannelAlive(connectionId, database, channel(key))) {
      state.open = false;
      state.statements = 0;
      this.update();
      throw new Error('The connection dropped, so the open transaction was rolled back by the server. Nothing from it was saved.');
    }
    const adapter = await this.manager.adapter(connectionId, database, channel(key));
    if (!state.open) {
      await adapter.query(adapter.dialect === 'mysql' ? 'START TRANSACTION' : 'BEGIN', [], { maxRows: 1 });
      state.open = true;
      state.statements = 0;
    }
    return adapter;
  }

  /** Counts statements run inside the open transaction, for the status bar. */
  noteStatement(document: vscode.TextDocument): void {
    const state = this.manual.get(document.uri.toString());
    if (state?.open) {
      state.statements += 1;
      this.update();
    }
  }

  async setManual(document: vscode.TextDocument, connectionId: string, database: string | undefined, manual: boolean): Promise<void> {
    const key = document.uri.toString();
    if (manual) {
      if (this.manager.config(connectionId).dialect === 'sqlite') {
        void vscode.window.showInformationMessage('Manual transactions are available for PostgreSQL and MySQL connections.');
        return;
      }
      this.manual.set(key, { connectionId, database, open: false, statements: 0 });
    } else {
      const state = this.manual.get(key);
      if (state?.open && !(await this.finishBeforeLeaving(document, state))) {
        return;
      }
      this.manual.delete(key);
      if (state) await this.manager.closeChannel(state.connectionId, state.database, channel(key));
    }
    this.update();
  }

  async commit(document: vscode.TextDocument): Promise<void> {
    await this.finish(document, 'COMMIT');
  }

  async rollback(document: vscode.TextDocument): Promise<void> {
    await this.finish(document, 'ROLLBACK');
  }

  /** Shows the status bar menu: commit, roll back, or switch mode. */
  async showMenu(document: vscode.TextDocument, connectionId: string | undefined, database: string | undefined): Promise<void> {
    const state = this.manual.get(document.uri.toString());
    const items: (vscode.QuickPickItem & { run: () => Promise<void> })[] = [];
    if (state?.open) {
      items.push(
        { label: '$(check) Commit', description: `${state.statements} statement(s)`, run: () => this.commit(document) },
        { label: '$(discard) Roll back', description: 'Undo everything since the transaction began', run: () => this.rollback(document) },
      );
    }
    if (connectionId) {
      items.push(
        state
          ? { label: '$(sync) Switch to auto-commit', description: 'Every statement is saved as soon as it runs', run: () => this.setManual(document, connectionId, database, false) }
          : { label: '$(debug-pause) Switch to manual commit', description: 'Statements stay in a transaction until you commit or roll back', run: () => this.setManual(document, connectionId, database, true) },
      );
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: state?.open ? 'Transaction open' : 'Transaction mode' });
    await picked?.run();
  }

  private async finish(document: vscode.TextDocument, verb: 'COMMIT' | 'ROLLBACK'): Promise<void> {
    const key = document.uri.toString();
    const state = this.manual.get(key);
    if (!state?.open) {
      void vscode.window.showInformationMessage('There is no open transaction in this editor.');
      return;
    }
    try {
      if (!this.manager.isChannelAlive(state.connectionId, state.database, channel(key))) {
        throw new Error('The connection dropped, so the server already rolled the transaction back.');
      }
      const adapter = await this.manager.adapter(state.connectionId, state.database, channel(key));
      await adapter.query(verb, [], { maxRows: 1 });
      log.info(`${verb} after ${state.statements} statement(s)`);
      vscode.window.setStatusBarMessage(verb === 'COMMIT' ? 'Data Studio: transaction committed' : 'Data Studio: transaction rolled back', 3000);
    } finally {
      state.open = false;
      state.statements = 0;
      this.update();
    }
  }

  /** Asks what to do with an open transaction. False when the user cancels. */
  private async finishBeforeLeaving(document: vscode.TextDocument, state: ManualState): Promise<boolean> {
    const answer = await vscode.window.showWarningMessage(
      `This editor has an open transaction with ${state.statements} statement(s). Commit or roll it back?`,
      { modal: true },
      'Commit',
      'Roll Back',
    );
    if (answer === 'Commit') await this.commit(document);
    else if (answer === 'Roll Back') await this.rollback(document);
    return answer !== undefined;
  }

  private async onClosed(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    const state = this.manual.get(key);
    if (!state) return;
    this.manual.delete(key);
    if (state.open) {
      log.warn(`Editor closed with an open transaction (${state.statements} statement(s)); rolling back`);
      void vscode.window.showWarningMessage('An editor with an open transaction was closed, so the transaction was rolled back.');
    }
    // Closing the session ends the transaction; the server rolls back anything uncommitted.
    await this.manager.closeChannel(state.connectionId, state.database, channel(key));
    this.update();
  }

  private update(): void {
    const document = vscode.window.activeTextEditor?.document;
    const state = document ? this.manual.get(document.uri.toString()) : undefined;
    void vscode.commands.executeCommand('setContext', CONTEXT_MANUAL, Boolean(state));
    void vscode.commands.executeCommand('setContext', CONTEXT_OPEN, Boolean(state?.open));
    if (!document || document.languageId !== 'sql') {
      this.statusItem.hide();
      return;
    }
    if (!state) {
      this.statusItem.text = '$(sync) Auto-commit';
      this.statusItem.tooltip = 'Data Studio: every statement is saved as soon as it runs. Click to switch to manual commit.';
      this.statusItem.backgroundColor = undefined;
    } else if (state.open) {
      this.statusItem.text = `$(warning) Transaction open · ${state.statements}`;
      this.statusItem.tooltip = 'Data Studio: changes are not saved until you commit. Click to commit or roll back.';
      this.statusItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.statusItem.text = '$(debug-pause) Manual commit';
      this.statusItem.tooltip = 'Data Studio: the next statement starts a transaction that you commit or roll back.';
      this.statusItem.backgroundColor = undefined;
    }
    this.statusItem.show();
  }
}

function channel(documentUri: string): string {
  return `tx:${documentUri}`;
}
