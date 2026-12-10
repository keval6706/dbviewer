import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import { describeConnection, type ConnectionConfig } from '../connections/model';
import type { ColumnInfo, TableRef } from '../shared/types';
import { errorMessage } from '../util/errors';

export type ExplorerNode =
  | { readonly type: 'connection'; readonly config: ConnectionConfig }
  | { readonly type: 'schema'; readonly connectionId: string; readonly schema: string }
  | { readonly type: 'table'; readonly connectionId: string; readonly table: TableRef; readonly kind: 'table' | 'view' }
  | { readonly type: 'column'; readonly connectionId: string; readonly column: ColumnInfo }
  | { readonly type: 'message'; readonly text: string; readonly isError: boolean };

const DIALECT_LABEL = { postgres: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite' } as const;

export class ExplorerProvider implements vscode.TreeDataProvider<ExplorerNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<ExplorerNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: vscode.Disposable;

  constructor(private readonly manager: ConnectionManager) {
    this.subscription = manager.onDidChange(() => this.refresh());
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }

  getTreeItem(node: ExplorerNode): vscode.TreeItem {
    switch (node.type) {
      case 'connection':
        return this.connectionItem(node.config);
      case 'schema': {
        const item = new vscode.TreeItem(node.schema, vscode.TreeItemCollapsibleState.Collapsed);
        item.iconPath = new vscode.ThemeIcon('symbol-namespace');
        item.contextValue = 'schema';
        return item;
      }
      case 'table': {
        const item = new vscode.TreeItem(node.table.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.iconPath = new vscode.ThemeIcon(node.kind === 'view' ? 'eye' : 'table');
        item.contextValue = 'table';
        item.description = node.kind === 'view' ? 'view' : undefined;
        item.command = { command: 'dataStudio.openTable', title: 'Open Table', arguments: [node] };
        return item;
      }
      case 'column': {
        const c = node.column;
        const item = new vscode.TreeItem(c.name, vscode.TreeItemCollapsibleState.None);
        item.description = `${c.dataType}${c.nullable ? '' : ' not null'}`;
        item.iconPath = new vscode.ThemeIcon(c.isPrimaryKey ? 'key' : 'symbol-field');
        item.contextValue = 'column';
        return item;
      }
      case 'message': {
        const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon(node.isError ? 'error' : 'info');
        item.tooltip = node.text;
        return item;
      }
    }
  }

  async getChildren(node?: ExplorerNode): Promise<ExplorerNode[]> {
    if (!node) {
      return this.manager.store
        .list()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((config) => ({ type: 'connection', config }));
    }
    try {
      return await this.loadChildren(node);
    } catch (error) {
      return [{ type: 'message', text: errorMessage(error), isError: true }];
    }
  }

  private async loadChildren(node: ExplorerNode): Promise<ExplorerNode[]> {
    switch (node.type) {
      case 'connection': {
        const id = node.config.id;
        const adapter = await this.manager.adapter(id);
        if (adapter.dialect === 'sqlite') {
          return this.tables(id, 'main');
        }
        const schemas = await adapter.listSchemas();
        return schemas.map((schema) => ({ type: 'schema', connectionId: id, schema }));
      }
      case 'schema':
        return this.tables(node.connectionId, node.schema);
      case 'table': {
        const adapter = await this.manager.adapter(node.connectionId);
        const columns = await adapter.listColumns(node.table);
        return columns.map((column) => ({ type: 'column', connectionId: node.connectionId, column }));
      }
      default:
        return [];
    }
  }

  private async tables(connectionId: string, schema: string): Promise<ExplorerNode[]> {
    const adapter = await this.manager.adapter(connectionId);
    const tables = await adapter.listTables(schema);
    if (tables.length === 0) {
      return [{ type: 'message', text: 'No tables', isError: false }];
    }
    return tables.map((t) => ({
      type: 'table',
      connectionId,
      table: { schema: t.schema, name: t.name },
      kind: t.kind,
    }));
  }

  private connectionItem(config: ConnectionConfig): vscode.TreeItem {
    const connected = this.manager.isConnected(config.id);
    const item = new vscode.TreeItem(config.name, vscode.TreeItemCollapsibleState.Collapsed);
    item.id = `connection:${config.id}:${connected ? 'on' : 'off'}`;
    item.description = DIALECT_LABEL[config.dialect];
    item.tooltip = describeConnection(config);
    item.iconPath = new vscode.ThemeIcon(
      'database',
      connected ? new vscode.ThemeColor('testing.iconPassed') : undefined,
    );
    item.contextValue = connected ? 'connection.connected' : 'connection.disconnected';
    return item;
  }
}
