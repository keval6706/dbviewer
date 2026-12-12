import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../adapters/types';
import type { ConnectionManager } from '../connections/manager';
import type { Dialect } from '../shared/types';
import { log } from '../util/log';

interface ManualState {
  connectionId: string;
  database: string | undefined;
  dialect: Dialect;
  /** The manager channel of this editor's own session. Fixed for the state's life, so it survives a URI change. */
  readonly channel: string;
  open: boolean;
  statements: number;
  /** Set once the state is dropped, so work still in flight for it can tell. */
  removed: boolean;
}

/** A state whose editor just closed, waiting to see whether the editor reopened under another URI. */
interface ClosedState {
  readonly state: ManualState;
  readonly text: string;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * How a statement affects the manual transaction it runs in.
 * - `ends`: it commits or rolls back (COMMIT, ROLLBACK, END, ABORT, PREPARE TRANSACTION).
 * - `chain`: it commits or rolls back and immediately opens a new transaction (… AND CHAIN).
 * - `implicitCommit`: MySQL commits the open transaction before running it (most DDL, LOCK TABLES, …).
 * - `control`: it would start a transaction or change autocommit itself; not allowed in manual mode.
 * - `none`: an ordinary statement.
 */
export type TransactionEffect = 'none' | 'ends' | 'chain' | 'implicitCommit' | 'control';

const CONTEXT_MANUAL = 'dataStudio.manualCommit';
const CONTEXT_OPEN = 'dataStudio.transactionOpen';

/**
 * How long a closed editor's manual state waits for the same editor to reappear under another URI
 * (an untitled editor saved to a file, or a language mode change) before its session is closed.
 */
const REOPEN_GRACE_MS = 1500;

/** MySQL statements that implicitly commit the open transaction (first keyword). */
const MYSQL_IMPLICIT_COMMIT = new Set([
  'create', 'alter', 'drop', 'rename', 'truncate', 'grant', 'revoke', 'install', 'uninstall',
  'analyze', 'optimize', 'repair', 'flush', 'cache',
]);

/**
 * Manual-commit mode for SQL editors. Each editor in that mode gets its own database session, so
 * its open transaction never mixes with table tabs, autocomplete or other editors on the same
 * connection. Auto-commit (the default) runs every statement on the shared session.
 */
export class TransactionManager implements vscode.Disposable {
  private readonly manual = new Map<string, ManualState>();
  /** Editors closed in the last REOPEN_GRACE_MS, by their old URI. */
  private readonly closed = new Map<string, ClosedState>();
  /** Old URI → new URI for states that moved, so runs still in flight on the old document find them. */
  private readonly moved = new Map<string, string>();
  /** SQL documents opened in the last REOPEN_GRACE_MS, in case they open before the old one closes. */
  private recentlyOpened: { readonly document: vscode.TextDocument; readonly at: number }[] = [];
  private nextChannel = 0;
  private readonly statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly manager: ConnectionManager) {
    this.statusItem.command = 'dataStudio.transactionMenu';
    this.disposables.push(
      this.statusItem,
      vscode.window.onDidChangeActiveTextEditor(() => this.update()),
      vscode.workspace.onDidOpenTextDocument((document) => this.onOpened(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.onClosed(document)),
    );
    this.update();
  }

  dispose(): void {
    for (const state of this.manual.values()) {
      void this.drop(state);
    }
    for (const entry of this.closed.values()) {
      clearTimeout(entry.timer);
      void this.drop(entry.state);
    }
    this.manual.clear();
    this.closed.clear();
    this.disposables.forEach((d) => d.dispose());
  }

  isManual(document: vscode.TextDocument): boolean {
    return this.stateFor(document) !== undefined;
  }

  /**
   * Checks statements before a manual-mode run. Returns an error for statements that would start a
   * transaction or change autocommit on the editor's session, which would defeat manual mode.
   */
  blockedStatement(document: vscode.TextDocument, statements: readonly string[]): string | undefined {
    const state = this.stateFor(document);
    if (!state) return undefined;
    const blocked = statements.find((sql) => transactionEffect(sql, state.dialect) === 'control');
    return blocked === undefined
      ? undefined
      : `This editor is in manual-commit mode, which starts transactions for you. Remove BEGIN / START TRANSACTION / SET autocommit, or switch the editor to auto-commit.\n\n${blocked}`;
  }

  /**
   * The adapter a statement from this editor runs on. In manual mode it starts a transaction on
   * the editor's own session first, if none is open and the statement is an ordinary one.
   * `wasManual` says the run started in manual mode, so the run fails rather than falling back to
   * the shared auto-commit session if the editor left manual mode meanwhile.
   */
  async adapterFor(
    document: vscode.TextDocument,
    connectionId: string,
    database: string | undefined,
    sql?: string,
    wasManual = false,
  ): Promise<DatabaseAdapter> {
    const state = this.stateFor(document);
    if (!state) {
      if (wasManual) {
        throw new Error('This editor left manual-commit mode while the statements were running, so the rest were not run.');
      }
      return this.manager.adapter(connectionId, database);
    }
    if (state.connectionId !== connectionId || state.database !== database) {
      await this.rebind(state, connectionId, database);
    }
    if (state.open && !this.manager.isChannelAlive(state.connectionId, state.database, state.channel)) {
      this.markClosed(state);
      throw new Error('The connection dropped, so the open transaction was rolled back by the server. Nothing from it was saved.');
    }
    const adapter = await this.manager.adapter(connectionId, database, state.channel);
    if (state.removed) {
      // The editor closed (or left manual mode) while the session was connecting: don't leak it.
      await this.manager.closeChannel(connectionId, database, state.channel);
      throw new Error('This editor was closed or left manual-commit mode, so the statement was not run.');
    }
    const effect = sql === undefined ? 'none' : transactionEffect(sql, state.dialect);
    if (!state.open && effect === 'none') {
      await adapter.query(adapter.dialect === 'mysql' ? 'START TRANSACTION' : 'BEGIN', [], { maxRows: 1 });
      state.open = true;
      state.statements = 0;
      this.update();
    }
    return adapter;
  }

  /**
   * Records a statement that ran (or failed) in this editor: counts it inside the open transaction,
   * or notices that it ended the transaction on the server.
   */
  noteStatement(document: vscode.TextDocument, sql = '', succeeded = true): void {
    const state = this.stateFor(document);
    if (!state) return;
    const effect = transactionEffect(sql, state.dialect);
    if (effect === 'ends') {
      // A failed COMMIT still ends the transaction (the server rolls it back), so close either way.
      if (state.open) {
        this.markClosed(state);
        vscode.window.setStatusBarMessage('Data Studio: transaction ended by a statement in the editor', 3000);
      }
      return;
    }
    if (effect === 'chain') {
      if (succeeded && state.open) {
        state.statements = 0;
        this.update();
      }
      return;
    }
    if (effect === 'implicitCommit') {
      // MySQL commits before it runs the statement, so even a failing one usually ends the transaction.
      if (state.open) {
        const count = state.statements;
        this.markClosed(state);
        if (count > 0) {
          void vscode.window.showInformationMessage(
            `MySQL committed the open transaction (${count} statement(s)) implicitly before running this statement. The next statement starts a new transaction.`,
          );
        }
      }
      return;
    }
    if (succeeded && state.open) {
      state.statements += 1;
      this.update();
    }
  }

  async setManual(document: vscode.TextDocument, connectionId: string, database: string | undefined, manual: boolean): Promise<void> {
    const key = this.keyFor(document);
    if (manual) {
      const dialect = this.manager.config(connectionId).dialect;
      if (dialect === 'sqlite') {
        void vscode.window.showInformationMessage('Manual transactions are available for PostgreSQL, MySQL and DuckDB connections.');
        return;
      }
      this.nextChannel += 1;
      this.manual.set(key, { connectionId, database, dialect, channel: `tx:${this.nextChannel}`, open: false, statements: 0, removed: false });
    } else {
      const state = this.manual.get(key);
      if (state?.open && !(await this.finishBeforeLeaving(document, state))) {
        return;
      }
      if (state && this.manual.get(key) === state) {
        this.manual.delete(key);
        await this.drop(state);
      }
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
    const state = this.stateFor(document);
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
    const state = this.stateFor(document);
    if (!state?.open) {
      void vscode.window.showInformationMessage('There is no open transaction in this editor.');
      return;
    }
    try {
      if (!this.manager.isChannelAlive(state.connectionId, state.database, state.channel)) {
        throw new Error('The connection dropped, so the server already rolled the transaction back.');
      }
      const adapter = await this.manager.adapter(state.connectionId, state.database, state.channel);
      await adapter.query(verb, [], { maxRows: 1 });
      log.info(`${verb} after ${state.statements} statement(s)`);
      vscode.window.setStatusBarMessage(verb === 'COMMIT' ? 'Data Studio: transaction committed' : 'Data Studio: transaction rolled back', 3000);
    } finally {
      this.markClosed(state);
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

  /**
   * Points a manual editor without an open transaction at another connection or database. With an
   * open transaction that would strand it on the old session, so the user must finish it first.
   */
  private async rebind(state: ManualState, connectionId: string, database: string | undefined): Promise<void> {
    if (state.open) {
      throw new Error('This editor switched connection while a transaction was open. Commit or roll back first.');
    }
    const dialect = this.manager.config(connectionId).dialect;
    if (dialect === 'sqlite') {
      throw new Error('Manual transactions are available for PostgreSQL, MySQL and DuckDB connections. Switch this editor to auto-commit to run on this connection.');
    }
    const previous = { connectionId: state.connectionId, database: state.database };
    state.connectionId = connectionId;
    state.database = database;
    state.dialect = dialect;
    await this.manager.closeChannel(previous.connectionId, previous.database, state.channel);
  }

  /*
   * Closing and reopening. Manual state is keyed by document URI, but some editor changes close a
   * document and open "the same" one under another URI or language: saving an untitled editor
   * opens the file document and then closes the untitled one, and a language mode change closes
   * and reopens the document. Rolling back there would lose the user's work. So on close the state
   * waits REOPEN_GRACE_MS; if a document with exactly the same text opened just before or opens
   * within that window (and has no manual state of its own), the state, its session and its open
   * transaction move to it. Otherwise the session is closed, which rolls back anything uncommitted.
   * Matching on text is a heuristic: two editors with identical text opened at the same moment
   * could swap, which is harmless for an empty or unchanged buffer.
   */
  private onOpened(document: vscode.TextDocument): void {
    const now = Date.now();
    this.recentlyOpened = [...this.recentlyOpened.filter((entry) => now - entry.at < REOPEN_GRACE_MS), { document, at: now }];
    if (this.closed.size === 0 || this.manual.has(this.keyFor(document))) return;
    const text = document.getText();
    for (const [oldKey, entry] of this.closed) {
      if (entry.text === text) {
        clearTimeout(entry.timer);
        this.closed.delete(oldKey);
        this.adopt(oldKey, entry.state, document);
        return;
      }
    }
  }

  private onClosed(document: vscode.TextDocument): void {
    const key = this.keyFor(document);
    const state = this.manual.get(key);
    if (!state) return;
    this.manual.delete(key);
    const text = document.getText();
    const now = Date.now();
    const successor = this.recentlyOpened.find(
      (entry) =>
        now - entry.at < REOPEN_GRACE_MS &&
        entry.document !== document &&
        !entry.document.isClosed &&
        !this.manual.has(this.keyFor(entry.document)) &&
        entry.document.getText() === text,
    );
    if (successor) {
      this.adopt(key, state, successor.document);
      return;
    }
    const timer = setTimeout(() => void this.expire(key), REOPEN_GRACE_MS);
    this.closed.set(key, { state, text, timer });
    this.update();
  }

  private adopt(oldKey: string, state: ManualState, document: vscode.TextDocument): void {
    const newKey = this.keyFor(document);
    this.manual.set(newKey, state);
    this.moved.set(oldKey, newKey);
    log.info(`Manual transaction state moved to ${document.uri.toString(true)}`);
    this.update();
  }

  private async expire(key: string): Promise<void> {
    const entry = this.closed.get(key);
    if (!entry) return;
    this.closed.delete(key);
    for (const [from, to] of this.moved) {
      if (from === key || to === key) this.moved.delete(from);
    }
    if (entry.state.open) {
      log.warn(`Editor closed with an open transaction (${entry.state.statements} statement(s)); rolling back`);
      void vscode.window.showWarningMessage('An editor with an open transaction was closed, so the transaction was rolled back.');
    }
    // Closing the session ends the transaction; the server rolls back anything uncommitted.
    await this.drop(entry.state);
    this.update();
  }

  /** Marks a state gone and closes its session. */
  private async drop(state: ManualState): Promise<void> {
    state.removed = true;
    state.open = false;
    await this.manager.closeChannel(state.connectionId, state.database, state.channel);
  }

  private markClosed(state: ManualState): void {
    state.open = false;
    state.statements = 0;
    this.update();
  }

  private stateFor(document: vscode.TextDocument): ManualState | undefined {
    const key = this.keyFor(document);
    return this.manual.get(key) ?? this.manual.get(this.moved.get(key) ?? '') ?? this.closed.get(key)?.state;
  }

  private keyFor(document: vscode.TextDocument): string {
    return document.uri.toString();
  }

  private update(): void {
    const document = vscode.window.activeTextEditor?.document;
    const state = document ? this.manual.get(this.keyFor(document)) : undefined;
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

/** The first few keywords of a statement, lower-cased, skipping comments. */
function leadingWords(sql: string, mysql: boolean, count: number): string[] {
  const comments = mysql ? /\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*|#[^\n]*/gm : /\/\*[\s\S]*?\*\/|--[^\n]*/g;
  return sql
    .slice(0, 2000)
    .replace(comments, ' ')
    .trim()
    .split(/[^A-Za-z_]+/)
    .filter(Boolean)
    .slice(0, count)
    .map((word) => word.toLowerCase());
}

/** Classifies how a statement affects an open manual transaction. See {@link TransactionEffect}. */
export function transactionEffect(sql: string, dialect: Dialect): TransactionEffect {
  const mysql = dialect === 'mysql';
  const words = leadingWords(sql, mysql, 4);
  const [first, second] = words;
  if (!first) return 'none';
  const chained = words.includes('chain') && !words.includes('no');
  switch (first) {
    case 'begin':
      // MariaDB's `BEGIN NOT ATOMIC` opens a compound statement, not a transaction.
      return second === 'not' ? 'none' : 'control';
    case 'start':
      return second === 'transaction' ? 'control' : mysql && (second === 'replica' || second === 'slave') ? 'implicitCommit' : 'none';
    case 'set':
      return mysql && words.slice(1, 3).includes('autocommit') ? 'control' : 'none';
    case 'commit':
    case 'end':
    case 'abort':
      if (second === 'prepared') return 'none';
      return chained ? 'chain' : 'ends';
    case 'rollback':
      // ROLLBACK [WORK | TRANSACTION] TO [SAVEPOINT] keeps the transaction open.
      if (second === 'prepared' || words.slice(1, 3).includes('to')) return 'none';
      return chained ? 'chain' : 'ends';
    case 'prepare':
      return !mysql && second === 'transaction' ? 'ends' : 'none';
    default:
      return mysql ? mysqlImplicitCommit(words) : 'none';
  }
}

function mysqlImplicitCommit(words: readonly string[]): TransactionEffect {
  const [first, second] = words;
  if ((first === 'create' || first === 'drop') && (second === 'temporary' || (second === 'or' && words.includes('temporary')))) {
    return 'none';
  }
  if (MYSQL_IMPLICIT_COMMIT.has(first ?? '')) return 'implicitCommit';
  if (first === 'lock' && (second === 'tables' || second === 'table')) return 'implicitCommit';
  if (first === 'check' && second === 'table') return 'implicitCommit';
  if (first === 'load' && second === 'index') return 'implicitCommit';
  if (first === 'stop' && (second === 'replica' || second === 'slave')) return 'implicitCommit';
  if (first === 'change' && (second === 'master' || second === 'replication')) return 'implicitCommit';
  if (first === 'reset' && second !== 'persist') return 'implicitCommit';
  if (first === 'set' && second === 'password') return 'implicitCommit';
  return 'none';
}
