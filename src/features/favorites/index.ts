/** Favorite tables and recently opened tables, shown first under each connection in the Connections view. */
import * as vscode from 'vscode';
import type { ExplorerNode } from '../../tree/explorer';
import { shortcutOf } from '../../tree/shortcutNodes';
import type { FeatureContext } from '../context';

type TableNode = Extract<ExplorerNode, { type: 'table' }>;

function asTable(node: unknown): TableNode | undefined {
  const candidate = node as Partial<TableNode> | undefined;
  return candidate?.type === 'table' && candidate.scope && candidate.table ? (candidate as TableNode) : undefined;
}

/** The connection of a Recent folder or connection node; undefined for anything else (then all are cleared). */
function asConnectionId(node: unknown): string | undefined {
  const n = node as ExplorerNode | undefined;
  if (n?.type === 'shortcuts') return n.connectionId;
  if (n?.type === 'connection') return n.config.id;
  return undefined;
}

/** Setting dataStudio.explorer.showRecentTables. */
export function showRecentTables(): boolean {
  return vscode.workspace.getConfiguration('dataStudio.explorer').get<boolean>('showRecentTables', true);
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  const { shortcuts } = ctx;
  const needTable = () => void vscode.window.showInformationMessage('Right-click a table or view in the Connections view.');
  return [
    ctx.command('dataStudio.addFavorite', async (node: unknown) => {
      const table = asTable(node);
      if (!table) return needTable();
      await shortcuts.addFavorite(shortcutOf(table));
    }),
    ctx.command('dataStudio.removeFavorite', async (node: unknown) => {
      const table = asTable(node);
      if (!table) return needTable();
      await shortcuts.removeFavorite(shortcutOf(table));
    }),
    ctx.command('dataStudio.clearRecentTables', async (node: unknown) => {
      const connectionId = asConnectionId(node);
      await shortcuts.clearRecent(connectionId);
      vscode.window.setStatusBarMessage(connectionId ? 'Cleared recent tables of this connection' : 'Cleared all recent tables', 2000);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('dataStudio.explorer.showRecentTables')) {
        ctx.refreshExplorer();
      }
    }),
  ];
}
