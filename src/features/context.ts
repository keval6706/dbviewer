import type * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { ConnectionStore } from '../connections/store';
import type { EditorConnections } from '../query/editorConnections';
import type { QueryHistory } from '../query/history';
import type { QueryRunner } from '../query/runner';
import type { TransactionManager } from '../query/transactions';
import type { TableShortcuts } from './favorites/store';

/**
 * Everything a feature module needs. Each feature exports
 * `register(ctx: FeatureContext): vscode.Disposable[]` from src/features/<name>/index.ts,
 * and lists its commands, menus and settings in package.json.
 */
export interface FeatureContext {
  readonly context: vscode.ExtensionContext;
  readonly extensionUri: vscode.Uri;
  readonly manager: ConnectionManager;
  readonly store: ConnectionStore;
  readonly editors: EditorConnections;
  readonly runner: QueryRunner;
  readonly transactions: TransactionManager;
  readonly history: QueryHistory;
  /** Favorite and recently opened tables shown in the Connections view. */
  readonly shortcuts: TableShortcuts;
  /** Refreshes the Connections tree. */
  readonly refreshExplorer: () => void;
  /** Fires when the Connections tree is refreshed: the Refresh button or an object change. */
  readonly onDidRefreshExplorer: vscode.Event<void>;
  /** Shows the connection in the Connections view, selecting it. */
  readonly revealConnection: (connectionId: string) => Promise<void>;
  /** Re-reads code lenses after an editor's connection changes. */
  readonly refreshCodeLenses: () => void;
  /** Wraps a command handler so errors show a message instead of disappearing. */
  readonly command: (id: string, fn: (...args: never[]) => unknown) => vscode.Disposable;
}
