import * as vscode from 'vscode';
import type { ConnectionStore } from '../connections/store';
import type { HistoryEntry, QueryHistory, SavedQueries, SavedQuery } from '../query/history';

export type HistoryNode = { readonly type: 'history'; readonly entry: HistoryEntry };
export type SavedNode = { readonly type: 'saved'; readonly query: SavedQuery };

const MAX_SHOWN = 200;

export function firstLine(sql: string, max = 80): string {
  const line = sql.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function timeAgo(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString();
}

function sqlTooltip(sql: string, extra: string): vscode.MarkdownString {
  const tooltip = new vscode.MarkdownString(extra ? `${extra}\n\n` : '');
  tooltip.appendCodeblock(sql.length > 2000 ? `${sql.slice(0, 2000)}\n…` : sql, 'sql');
  return tooltip;
}

/** Recent statements, newest first. */
export class HistoryProvider implements vscode.TreeDataProvider<HistoryNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };

  constructor(
    private readonly history: QueryHistory,
    private readonly store: ConnectionStore,
  ) {
    this.subscription = history.onDidChange(() => this.changed.fire());
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }

  getTreeItem({ entry }: HistoryNode): vscode.TreeItem {
    const item = new vscode.TreeItem(firstLine(entry.sql), vscode.TreeItemCollapsibleState.None);
    const connection = this.store.get(entry.connectionId)?.name ?? 'removed connection';
    const outcome = entry.error
      ? 'failed'
      : entry.rows !== undefined
        ? `${entry.rows} rows`
        : entry.affected !== undefined
          ? `${entry.affected} affected`
          : '';
    item.description = [connection + (entry.database ? `/${entry.database}` : ''), timeAgo(entry.at), outcome].filter(Boolean).join(' · ');
    item.tooltip = sqlTooltip(entry.sql, entry.error ? `**Failed:** ${entry.error}` : `${new Date(entry.at).toLocaleString()}${entry.durationMs !== undefined ? ` · ${entry.durationMs} ms` : ''}`);
    item.iconPath = new vscode.ThemeIcon(entry.error ? 'error' : 'history', entry.error ? new vscode.ThemeColor('errorForeground') : undefined);
    item.contextValue = 'historyEntry';
    item.command = { command: 'dataStudio.openHistoryEntry', title: 'Open in Editor', arguments: [{ type: 'history', entry }] };
    return item;
  }

  getChildren(): HistoryNode[] {
    return this.history
      .list()
      .slice(0, MAX_SHOWN)
      .map((entry) => ({ type: 'history', entry }));
  }
}

/** Queries the user saved by name. */
export class SavedProvider implements vscode.TreeDataProvider<SavedNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };

  constructor(
    private readonly saved: SavedQueries,
    private readonly store: ConnectionStore,
  ) {
    this.subscription = saved.onDidChange(() => this.changed.fire());
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }

  getTreeItem({ query }: SavedNode): vscode.TreeItem {
    const item = new vscode.TreeItem(query.name, vscode.TreeItemCollapsibleState.None);
    const connection = query.connectionId ? this.store.get(query.connectionId)?.name : undefined;
    item.description = connection ? `${connection}${query.database ? `/${query.database}` : ''}` : firstLine(query.sql, 40);
    item.tooltip = sqlTooltip(query.sql, '');
    item.iconPath = new vscode.ThemeIcon('star-full');
    item.contextValue = 'savedQuery';
    item.command = { command: 'dataStudio.openSavedQuery', title: 'Open in Editor', arguments: [{ type: 'saved', query }] };
    return item;
  }

  getChildren(): SavedNode[] {
    return this.saved.list().map((query) => ({ type: 'saved', query }));
  }
}
