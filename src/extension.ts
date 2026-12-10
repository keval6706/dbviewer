import * as vscode from 'vscode';
import { SqlCompletionProvider } from './completion/provider';
import { SchemaCache } from './completion/schemaCache';
import { ConnectionManager } from './connections/manager';
import { ConnectionStore } from './connections/store';
import { RunCodeLensProvider } from './query/codeLens';
import { EditorConnections } from './query/editorConnections';
import { QueryRunner } from './query/runner';
import { KnownHosts } from './ssh/knownHosts';
import { ExplorerProvider, type ExplorerNode } from './tree/explorer';
import { initLog, log, showError, showLog } from './util/log';
import { copyName, openQueryEditor, showDefinition, toQueryTarget } from './commands/queryCommands';
import { ConnectionPanel } from './webview/connectionPanel';
import { TablePanel } from './webview/tablePanel';

type ConnectionNode = Extract<ExplorerNode, { type: 'connection' }>;
type TableNode = Extract<ExplorerNode, { type: 'table' }>;

let manager: ConnectionManager | undefined;

/** Returned from activate() so the extension-host tests can drive the extension directly. */
export interface DataStudioApi {
  readonly store: ConnectionStore;
  readonly manager: ConnectionManager;
  readonly editors: EditorConnections;
  readonly explorer: ExplorerProvider;
}

/** Wraps a command so failures show a message instead of disappearing. */
function safe<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void> {
  return async (...args: A) => {
    try {
      await fn(...args);
    } catch (error) {
      showError('Command failed', error);
    }
  };
}

export function activate(context: vscode.ExtensionContext): DataStudioApi {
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
  const explorer = new ExplorerProvider(connections);
  const editors = new EditorConnections(context.workspaceState, connections);
  const runner = new QueryRunner(extensionUri, connections, editors);
  const cache = new SchemaCache(connections);
  const codeLensChanged = new vscode.EventEmitter<void>();
  const codeLens = new RunCodeLensProvider(editors, connections, codeLensChanged.event);

  const sqlSelector: vscode.DocumentSelector = [{ language: 'sql' }];
  const command = (id: string, fn: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(id, safe(fn as (...args: unknown[]) => unknown));

  context.subscriptions.push(
    connections,
    explorer,
    editors,
    codeLensChanged,
    vscode.window.registerTreeDataProvider('dataStudio.connections', explorer),
    vscode.languages.registerCodeLensProvider(sqlSelector, codeLens),
    vscode.languages.registerCompletionItemProvider(sqlSelector, new SqlCompletionProvider(connections, editors, cache), '.', ' ', '"', '`'),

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
    command('dataStudio.openTable', (node: TableNode) =>
      TablePanel.show(extensionUri, connections, { ...node.scope, table: node.table, kind: node.kind }),
    ),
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
    command('dataStudio.copyName', (node: unknown) => copyName(node)),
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
  return { store, manager: connections, editors, explorer };
}

export async function deactivate(): Promise<void> {
  await manager?.dispose();
  manager = undefined;
}
