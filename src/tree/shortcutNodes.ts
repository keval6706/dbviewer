/** "Favorites" and "Recent" folders shown first under each connection. */
import * as vscode from 'vscode';
import type { ShortcutChange } from '../features/favorites/store';
import type { TableShortcut } from '../features/favorites/model';
import type { ExplorerNode, Scope } from './explorer';

export type ShortcutList = ShortcutChange['list'];
type TableNode = Extract<ExplorerNode, { type: 'table' }>;
type ShortcutsNode = Extract<ExplorerNode, { type: 'shortcuts' }>;

/** What the tree needs from the favorites and recent-tables store. */
export interface ExplorerShortcuts {
  favorites(connectionId: string): readonly TableShortcut[];
  recent(connectionId: string): readonly TableShortcut[];
  isFavorite(shortcut: TableShortcut): boolean;
  readonly onDidChange: vscode.Event<ShortcutChange>;
  /** Setting dataStudio.explorer.showRecentTables. */
  showRecent(): boolean;
}

const LABEL: Readonly<Record<ShortcutList, string>> = { favorites: 'Favorites', recent: 'Recent' };
const ICON: Readonly<Record<ShortcutList, string>> = { favorites: 'star-full', recent: 'history' };

/** The stored form of a table node. */
export function shortcutOf(node: TableNode): TableShortcut {
  const base = { connectionId: node.scope.connectionId, schema: node.table.schema, table: node.table.name, kind: node.kind };
  return node.scope.database === undefined ? base : { ...base, database: node.scope.database };
}

function entries(source: ExplorerShortcuts, connectionId: string, list: ShortcutList): readonly TableShortcut[] {
  if (list === 'recent') {
    return source.showRecent() ? source.recent(connectionId) : [];
  }
  return source.favorites(connectionId);
}

/** The non-empty shortcut folders of a connection: Favorites, then Recent. */
export function shortcutFolders(source: ExplorerShortcuts, connectionId: string): ShortcutsNode[] {
  return (['favorites', 'recent'] as const)
    .filter((list) => entries(source, connectionId, list).length > 0)
    .map((list) => ({ type: 'shortcuts', connectionId, list }));
}

/** Table nodes of a shortcut folder; they open, expand and act like the table in its schema. */
export function shortcutChildren(source: ExplorerShortcuts, node: ShortcutsNode): TableNode[] {
  return entries(source, node.connectionId, node.list).map((s) => {
    const scope: Scope = s.database === undefined ? { connectionId: s.connectionId } : { connectionId: s.connectionId, database: s.database };
    return { type: 'table', scope, table: { schema: s.schema, name: s.table }, kind: s.kind, origin: node.list };
  });
}

export function shortcutsItem(node: ShortcutsNode): vscode.TreeItem {
  const state = node.list === 'favorites' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
  const item = new vscode.TreeItem(LABEL[node.list], state);
  item.id = `shortcuts:${node.connectionId}/${node.list}`;
  item.iconPath = new vscode.ThemeIcon(ICON[node.list]);
  item.contextValue = `shortcuts.${node.list}`;
  return item;
}

/** Where a shortcut table lives, shown next to its name: "database · schema". */
export function shortcutDescription(node: TableNode): string {
  const schema = node.table.schema === 'main' && node.scope.database === undefined ? '' : node.table.schema;
  return [node.scope.database ?? '', schema].filter(Boolean).join(' · ');
}
