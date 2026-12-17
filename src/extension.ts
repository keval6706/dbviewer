import * as vscode from 'vscode';
import { withLatestState } from './util/latestMemento';
import { SqlCompletionProvider } from './completion/provider';
import { SchemaCache } from './completion/schemaCache';
import { ExpandStarCodeActionProvider } from './completion/expandStarAction';
import { ConnectionManager } from './connections/manager';
import { ConnectionStore } from './connections/store';
import { RunCodeLensProvider } from './query/codeLens';
import { EditorConnections } from './query/editorConnections';
import { QueryRunner } from './query/runner';
import { KnownHosts } from './ssh/knownHosts';
import { ExplorerProvider, type ExplorerNode } from './tree/explorer';
import { initLog, log, showError, showLog } from './util/log';
import { openQueryEditor, showDefinition, toQueryTarget } from './commands/queryCommands';
import { clearHistory, deleteSaved, openSql, renameSaved, saveQuery, searchQueries, sourceOf } from './commands/historyCommands';
import { QueryHistory, SavedQueries } from './query/history';
import { TransactionManager } from './query/transactions';
import { HistoryProvider, SavedProvider, type HistoryNode } from './tree/historyViews';
import type { FeatureContext } from './features/context';
import { FEATURES } from './features/registry';
import { csvViewers } from './features/csvViewer';
import type { CsvViewerStatus } from './features/csvViewer/page';
import { duckDbFileOverviews } from './features/duckdbFiles';
import type { FileOverviewStatus } from './features/openedFiles/fileOverview';
import { sqliteFileOverviews } from './features/sqliteFiles';
import { showRecentTables } from './features/favorites';
import { TableShortcuts } from './features/favorites/store';
import { isEngineDeclined } from './util/errors';
import { copyNodeName } from './tree/copyName';
import { ExplorerDragController } from './tree/dragAndDrop';
import { shortcutOf } from './tree/shortcutNodes';
import { ConnectionPanel } from './webview/connectionPanel';
import { TablePanel } from './webview/tablePanel';

type ConnectionNode = Extract<ExplorerNode, { type: 'connection' }>;
type TableNode = Extract<ExplorerNode, { type: 'table' }>;

let manager: ConnectionManager | undefined;

/**
 * Returned from activate() so the extension-host tests can drive the extension directly. Only returned in
 * test and development mode: every other installed extension can read an extension's exports, and this
 * object reaches the saved connections and their passwords.
 */
export interface DataStudioApi {
  readonly store: ConnectionStore;
  readonly manager: ConnectionManager;
  readonly editors: EditorConnections;
  readonly explorer: ExplorerProvider;
  readonly history: QueryHistory;
  readonly saved: SavedQueries;
  readonly transactions: TransactionManager;
  /** Favorite and recently opened tables. */
  readonly shortcuts: TableShortcuts;
  /** Drag support of the Connections view (inserts SQL names into editors). */
  readonly dragAndDrop: ExplorerDragController;
  /** SQLite database files open in the Data Studio custom editor. */
  readonly sqliteFiles: { readonly overviews: () => readonly FileOverviewStatus[] };
  /** Parquet and DuckDB files open in the Data Studio custom editor. */
  readonly duckdbFiles: { readonly overviews: () => readonly FileOverviewStatus[] };
  /** CSV files open in the CSV viewer. */
  readonly csvFiles: { readonly viewers: () => readonly CsvViewerStatus[] };
}

/** Wraps a command so failures show a message instead of disappearing. */
function safe<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void> {
  return async (...args: A) => {
    try {
      await fn(...args);
    } catch (error) {
      if (isEngineDeclined(error)) return;
      showError('Command failed', error);
    }
  };
}

export function activate(extensionContext: vscode.ExtensionContext): DataStudioApi | undefined {
  // Every reader of globalState/workspaceState sees this window's latest writes (see latestMemento).
  const context = withLatestState(extensionContext);
  const extensionUri = context.extensionUri;
  context.subscriptions.push(initLog());
  log.info(`Data Studio ${String(context.extension.packageJSON.version ?? '')} activated`);
  const store = new ConnectionStore(context.globalState, context.secrets);
  const knownHosts = new KnownHosts(context.globalState);
  manager = new ConnectionManager(
    store,
    vscode.Uri.joinPath(extensionUri, 'dist', 'sql-wasm.wasm').fsPath,
    knownHosts.verify,
  );
  const connections = manager;
  const shortcuts = new TableShortcuts(context.globalState);
  const explorer = new ExplorerProvider(connections, extensionUri, {
    favorites: (id) => shortcuts.favorites(id),
    recent: (id) => shortcuts.recent(id),
    isFavorite: (s) => shortcuts.isFavorite(s),
    onDidChange: shortcuts.onDidChange,
    showRecent: showRecentTables,
  });
  const dialectOf = (id: string) => store.get(id)?.dialect;
  const dragAndDrop = new ExplorerDragController(dialectOf);
  /** Forgets favorites and recent tables of connections that were removed. */
  const pruneShortcuts = () => shortcuts.prune(new Set(store.list().map((c) => c.id)));
  void pruneShortcuts().catch((error: unknown) => log.warn(`Could not tidy favorite tables: ${String(error)}`));
  const editors = new EditorConnections(context.workspaceState, connections);
  const history = new QueryHistory(context.globalState, () => {
    const config = vscode.workspace.getConfiguration('dataStudio.history');
    return { enabled: config.get<boolean>('enabled', true), maxEntries: config.get<number>('maxEntries', 1000) };
  });
  const saved = new SavedQueries(context.globalState);
  const transactions = new TransactionManager(connections);
  const runner = new QueryRunner(extensionUri, connections, editors, transactions, history);
  const historyView = new HistoryProvider(history, store);
  const savedView = new SavedProvider(saved, store);
  /** Opens SQL from history or a saved query, optionally running it at once. */
  const openSource = async (source: { sql: string; connectionId?: string; database?: string } | undefined, run: boolean) => {
    if (!source) return;
    const editor = await openSql(connections, editors, source);
    codeLensChanged.fire();
    if (run) await runner.run(editor, 'all');
  };
  const activeSql = () => {
    const editor = vscode.window.activeTextEditor;
    return editor?.document.languageId === 'sql' ? editor : undefined;
  };
  const cache = new SchemaCache(connections);
  const codeLensChanged = new vscode.EventEmitter<void>();
  const codeLens = new RunCodeLensProvider(editors, connections, codeLensChanged.event);
  const connectionsView = vscode.window.createTreeView('dataStudio.connections', { treeDataProvider: explorer, dragAndDropController: dragAndDrop });
  /** Reveals a connection; when the tree cannot (it is still loading), focuses the view and refreshes it. */
  const revealConnection = async (id: string): Promise<void> => {
    const node = explorer.connectionNode(id);
    try {
      if (!node) throw new Error('This connection no longer exists.');
      await connectionsView.reveal(node, { select: true, focus: true, expand: false });
    } catch (error) {
      log.warn(`Could not reveal the connection: ${String(error)}`);
      await vscode.commands.executeCommand('dataStudio.connections.focus');
      explorer.refresh();
    }
  };

  const sqlSelector: vscode.DocumentSelector = [{ language: 'sql' }];
  const command = (id: string, fn: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(id, safe(fn as (...args: unknown[]) => unknown));

  context.subscriptions.push(
    connections,
    runner,
    shortcuts,
    explorer,
    editors,
    codeLensChanged,
    connectionsView,
    transactions,
    historyView,
    savedView,
    vscode.window.registerTreeDataProvider('dataStudio.saved', savedView),
    vscode.window.registerTreeDataProvider('dataStudio.history', historyView),
    command('dataStudio.openHistoryEntry', (node: unknown) => openSource(sourceOf(node), false)),
    command('dataStudio.runHistoryEntry', (node: unknown) => openSource(sourceOf(node), true)),
    command('dataStudio.deleteHistoryEntry', async (node: HistoryNode) => history.remove(node.entry.id)),
    command('dataStudio.clearHistory', () => clearHistory(history)),
    command('dataStudio.saveQuery', (node?: unknown) => saveQuery(saved, editors, node)),
    command('dataStudio.openSavedQuery', (node: unknown) => openSource(sourceOf(node), false)),
    command('dataStudio.runSavedQuery', (node: unknown) => openSource(sourceOf(node), true)),
    command('dataStudio.renameSavedQuery', (node: unknown) => renameSaved(saved, node)),
    command('dataStudio.deleteSavedQuery', (node: unknown) => deleteSaved(saved, node)),
    command('dataStudio.searchQueries', async () => openSource(await searchQueries(history, saved, connections), false)),
    command('dataStudio.commit', async () => {
      const editor = activeSql();
      if (editor) await transactions.commit(editor.document);
    }),
    command('dataStudio.rollback', async () => {
      const editor = activeSql();
      if (editor) await transactions.rollback(editor.document);
    }),
    command('dataStudio.toggleAutoCommit', async () => {
      const editor = activeSql();
      const id = editor ? await editors.resolve(editor.document) : undefined;
      if (editor && id) await transactions.setManual(editor.document, id, editors.database(editor.document), !transactions.isManual(editor.document));
    }),
    command('dataStudio.transactionMenu', async () => {
      const editor = activeSql();
      if (editor) await transactions.showMenu(editor.document, editors.get(editor.document), editors.database(editor.document));
    }),
    vscode.languages.registerCodeLensProvider(sqlSelector, codeLens),
    vscode.languages.registerCompletionItemProvider(sqlSelector, new SqlCompletionProvider(connections, editors, cache), '.', ' ', '"', '`'),
    vscode.languages.registerCodeActionsProvider(sqlSelector, new ExpandStarCodeActionProvider(connections, editors, cache), {
      providedCodeActionKinds: ExpandStarCodeActionProvider.kinds,
    }),

    command('dataStudio.addConnection', () => ConnectionPanel.show(extensionUri, connections)),
    command('dataStudio.editConnection', (node: ConnectionNode) => ConnectionPanel.show(extensionUri, connections, node.config)),
    command('dataStudio.removeConnection', async (node: ConnectionNode) => {
      const answer = await vscode.window.showWarningMessage(
        `Remove the connection "${node.config.name}"? Its saved password is deleted too. The database itself is not touched.`,
        { modal: true },
        'Remove',
      );
      if (answer === 'Remove') {
        await connections.disconnect(node.config.id);
        await store.remove(node.config.id);
        await pruneShortcuts();
        explorer.refresh();
      }
    }),
    command('dataStudio.connect', async (node: ConnectionNode) => {
      await connections.adapter(node.config.id);
      explorer.refresh();
    }),
    command('dataStudio.disconnect', async (node: ConnectionNode) => {
      await connections.disconnect(node.config.id);
      cache.clear(node.config.id);
    }),
    command('dataStudio.showLogs', () => showLog()),
    command('dataStudio.refresh', () => {
      cache.clear();
      explorer.refresh();
    }),
    command('dataStudio.openTable', async (node: TableNode) => {
      TablePanel.show(extensionUri, connections, context.globalState, { ...node.scope, table: node.table, kind: node.kind });
      if (showRecentTables()) {
        // Remembering the table is a convenience; it must never stop the table from opening.
        await shortcuts.recordOpened(shortcutOf(node)).catch((error: unknown) => log.warn(`Could not record recent table: ${String(error)}`));
      }
    }),
    command('dataStudio.newQuery', async (arg?: unknown) => {
      await openQueryEditor(connections, editors, toQueryTarget(arg));
      codeLensChanged.fire();
    }),
    command('dataStudio.selectTop', async (arg?: unknown) => {
      const target = toQueryTarget(arg);
      const editor = await openQueryEditor(connections, editors, target);
      codeLensChanged.fire();
      if (editor && target?.table) {
        await runner.run(editor, 'all');
      }
    }),
    command('dataStudio.showDefinition', (node: unknown) => showDefinition(node)),
    command('dataStudio.copyName', (node: unknown) => copyNodeName(node, dialectOf)),
    command('dataStudio.selectConnection', async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        await editors.pick(editor.document);
        codeLensChanged.fire();
      }
    }),
    command('dataStudio.runQuery', async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        await runner.run(editor, editor.selection.isEmpty ? 'all' : 'selectionOrStatement');
      }
    }),
    command('dataStudio.runSelection', async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        await runner.run(editor, 'selectionOrStatement');
      }
    }),
    command('dataStudio.runRange', async (uri: vscode.Uri, start: number, end: number) => {
      const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
      if (editor && Number.isInteger(start) && Number.isInteger(end)) {
        await runner.run(editor, { start, end });
      }
    }),
  );
  const featureContext: FeatureContext = {
    context,
    extensionUri,
    manager: connections,
    store,
    editors,
    runner,
    transactions,
    history,
    shortcuts,
    refreshExplorer: () => explorer.refresh(),
    onDidRefreshExplorer: explorer.onDidRefresh,
    revealConnection,
    refreshCodeLenses: () => codeLensChanged.fire(),
    command,
  };
  for (const register of FEATURES) {
    context.subscriptions.push(...register(featureContext));
  }

  if (extensionContext.extensionMode === vscode.ExtensionMode.Production) return undefined;
  return { store, manager: connections, editors, explorer, history, saved, transactions, shortcuts, dragAndDrop,
    sqliteFiles: { overviews: sqliteFileOverviews }, duckdbFiles: { overviews: duckDbFileOverviews }, csvFiles: { viewers: csvViewers } };
}

export async function deactivate(): Promise<void> {
  await manager?.dispose();
  manager = undefined;
}
