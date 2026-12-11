import * as vscode from 'vscode';
import type { DatabaseAdapter, TableKind } from '../adapters/types';
import { effectiveDatabase, type ConnectionManager } from '../connections/manager';
import { describeConnection, type ConnectionConfig } from '../connections/model';
import type { TableRef } from '../shared/types';
import { connectionsIn, listFolders } from '../features/connectionSetup/folders';
import { errorMessage } from '../util/errors';
import { tableFolders } from './tableObjects';

/** Which connection, and for PostgreSQL which database, a node belongs to. */
export interface Scope {
  readonly connectionId: string;
  /** PostgreSQL only; undefined means the connection's default database. */
  readonly database?: string;
}

/** A database object shown as a tree leaf. */
export interface ObjectRef {
  readonly kind: 'routine' | 'sequence' | 'type' | 'index' | 'trigger' | 'constraint' | 'foreignKey' | 'column';
  readonly scope: Scope;
  readonly schema: string;
  readonly name: string;
  /** Routines: argument list, e.g. "(a integer)"; with the name it identifies an overload. */
  readonly signature?: string;
  /** Routines: function, procedure, aggregate or window. */
  readonly routineKind?: string;
  /** Table-level objects: the table they belong to. */
  readonly table?: string;
}

export type ExplorerNode =
  /** A folder of saved connections (contextValue 'connectionFolder'). */
  | { readonly type: 'connectionFolder'; readonly name: string }
  | { readonly type: 'connection'; readonly config: ConnectionConfig }
  | { readonly type: 'database'; readonly scope: Scope; readonly name: string; readonly isDefault: boolean }
  | { readonly type: 'schema'; readonly scope: Scope; readonly schema: string }
  | { readonly type: 'table'; readonly scope: Scope; readonly table: TableRef; readonly kind: TableKind }
  | {
      readonly type: 'folder';
      readonly id: string;
      readonly label: string;
      readonly icon: string;
      /** Children are loaded with the parent, so expanding a folder never queries again. */
      readonly items: readonly ExplorerNode[];
    }
  | {
      readonly type: 'leaf';
      readonly id: string;
      readonly label: string;
      readonly description?: string;
      readonly tooltip?: string;
      readonly icon: string;
      /** SQL shown by "Show Definition", when known. */
      readonly definition?: string;
      /** Expandable leaves (enum values, composite fields). */
      readonly children?: readonly ExplorerNode[];
      /** What the leaf stands for, so commands (definitions, DDL) can act on it. */
      readonly object?: ObjectRef;
    }
  | { readonly type: 'message'; readonly text: string; readonly isError: boolean };

const DIALECT_LABEL = { postgres: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite' } as const;
const ENV_LABEL = { none: '', development: 'DEV', staging: 'STAGING', production: 'PRODUCTION' } as const;
const ENV_COLOR: Partial<Record<ConnectionConfig['environment'], string>> = {
  development: 'charts.green',
  staging: 'charts.yellow',
  production: 'charts.red',
};
const KIND_ICON: Readonly<Record<TableKind, string>> = { table: 'table', view: 'eye', materializedView: 'layers', foreignTable: 'link-external' };

function scopeKey(scope: Scope): string {
  return `${scope.connectionId}/${scope.database ?? ''}`;
}

export class ExplorerProvider implements vscode.TreeDataProvider<ExplorerNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<ExplorerNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: vscode.Disposable;

  constructor(
    private readonly manager: ConnectionManager,
    /** Where media/db/*.svg live; without it connections fall back to a codicon. */
    private readonly extensionUri?: vscode.Uri,
  ) {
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
      case 'connectionFolder': {
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `connectionFolder:${node.name}`;
        item.iconPath = vscode.ThemeIcon.Folder;
        item.contextValue = 'connectionFolder';
        return item;
      }
      case 'connection':
        return this.connectionItem(node.config);
      case 'database': {
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `db:${scopeKey(node.scope)}`;
        item.iconPath = new vscode.ThemeIcon('database');
        item.description = node.isDefault ? 'default' : undefined;
        item.contextValue = 'database';
        return item;
      }
      case 'schema': {
        const item = new vscode.TreeItem(node.schema, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `schema:${scopeKey(node.scope)}/${node.schema}`;
        item.iconPath = new vscode.ThemeIcon('symbol-namespace');
        item.contextValue = 'schema';
        return item;
      }
      case 'table': {
        const item = new vscode.TreeItem(node.table.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `table:${scopeKey(node.scope)}/${node.table.schema}/${node.table.name}`;
        item.iconPath = new vscode.ThemeIcon(KIND_ICON[node.kind]);
        item.contextValue = 'table';
        item.tooltip = `${node.table.schema}.${node.table.name}`;
        item.command = { command: 'dataStudio.openTable', title: 'Open Table', arguments: [node] };
        return item;
      }
      case 'folder': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = node.id;
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.contextValue = 'folder';
        return item;
      }
      case 'leaf': {
        const collapsible = node.children?.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None;
        const item = new vscode.TreeItem(node.label, collapsible);
        item.id = node.id;
        item.description = node.description;
        item.tooltip = node.tooltip ?? node.definition;
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.contextValue = `object.${node.object?.kind ?? 'other'}${node.definition ? '.withDefinition' : ''}`;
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
      // Folders first, then ungrouped connections, each sorted by name.
      const configs = this.manager.store.list();
      return [
        ...listFolders(configs).map((name): ExplorerNode => ({ type: 'connectionFolder', name })),
        ...connectionsIn(configs, '').map((config): ExplorerNode => ({ type: 'connection', config })),
      ];
    }
    if (node.type === 'connectionFolder') {
      return connectionsIn(this.manager.store.list(), node.name).map((config) => ({ type: 'connection', config }));
    }
    try {
      return await this.loadChildren(node);
    } catch (error) {
      return [{ type: 'message', text: errorMessage(error), isError: true }];
    }
  }

  private async loadChildren(node: ExplorerNode): Promise<ExplorerNode[]> {
    switch (node.type) {
      case 'connection':
        return this.connectionChildren(node.config);
      case 'database': {
        const adapter = await this.manager.adapter(node.scope.connectionId, node.scope.database);
        const schemas = await adapter.listSchemas();
        return schemas.map((schema) => ({ type: 'schema', scope: node.scope, schema }));
      }
      case 'schema':
        return this.schemaFolders(node.scope, node.schema);
      case 'table': {
        const adapter = await this.manager.adapter(node.scope.connectionId, node.scope.database);
        return tableFolders(adapter, `${scopeKey(node.scope)}/${node.table.schema}/${node.table.name}`, node.table, node.scope);
      }
      case 'folder':
        return node.items.length ? [...node.items] : [{ type: 'message', text: 'None', isError: false }];
      case 'leaf':
        return [...(node.children ?? [])];
      default:
        return [];
    }
  }

  private async connectionChildren(config: ConnectionConfig): Promise<ExplorerNode[]> {
    const scope: Scope = { connectionId: config.id };
    const adapter = await this.manager.adapter(config.id);
    if (config.dialect === 'sqlite') {
      return this.schemaFolders(scope, 'main', adapter);
    }
    if (config.dialect === 'mysql') {
      const schemas = await adapter.listSchemas();
      return schemas.map((schema) => ({ type: 'schema', scope, schema }));
    }
    const defaultDb = effectiveDatabase(config);
    // A login without access to pg_database still sees the database it connected to.
    const databases = await adapter.listDatabases().catch(() => [defaultDb]);
    const names = databases.includes(defaultDb) ? databases : [defaultDb, ...databases];
    return names.map((name) => ({
      type: 'database',
      scope: { connectionId: config.id, database: name },
      name,
      isDefault: name === defaultDb,
    }));
  }

  /** Tables, views and the other objects of one schema, grouped into folders with counts. */
  private async schemaFolders(scope: Scope, schema: string, known?: DatabaseAdapter): Promise<ExplorerNode[]> {
    const adapter = known ?? (await this.manager.adapter(scope.connectionId, scope.database));
    const tables = await adapter.listTables(schema);
    const objects = await adapter.listSchemaObjects(schema);
    const base = `${scopeKey(scope)}/${schema}`;
    const tableNodes = (kind: TableKind): ExplorerNode[] =>
      tables
        .filter((t) => t.kind === kind)
        .map((t) => ({ type: 'table', scope, table: { schema: t.schema, name: t.name }, kind: t.kind }));
    const folder = (key: string, label: string, icon: string, items: readonly ExplorerNode[], always = false): ExplorerNode[] =>
      items.length || always ? [{ type: 'folder', id: `folder:${base}/${key}`, label: `${label} (${items.length})`, icon, items }] : [];

    const routines: ExplorerNode[] = objects.routines.map((r, i) => ({
      type: 'leaf',
      id: `routine:${base}/${r.name}/${i}`,
      label: r.name,
      description: `${r.signature}${r.returns ? ` → ${r.returns}` : ''}`,
      tooltip: `${r.kind} ${r.name}${r.signature}${r.returns ? ` returns ${r.returns}` : ''}`,
      icon: r.kind === 'procedure' ? 'symbol-event' : 'symbol-method',
      object: { kind: 'routine', scope, schema, name: r.name, signature: r.signature, routineKind: r.kind },
    }));
    const sequences: ExplorerNode[] = objects.sequences.map((name) => ({
      type: 'leaf', id: `seq:${base}/${name}`, label: name, icon: 'symbol-number',
      object: { kind: 'sequence', scope, schema, name },
    }));
    const types: ExplorerNode[] = objects.types.map((t) => ({
      type: 'leaf',
      id: `type:${base}/${t.name}`,
      label: t.name,
      description: t.kind === 'enum' ? `enum · ${t.details.length} values` : t.kind === 'domain' ? `domain · ${t.details[0] ?? ''}` : t.kind,
      tooltip: t.kind === 'enum' ? `${t.name}: ${t.details.join(', ')}` : undefined,
      icon: t.kind === 'enum' ? 'symbol-enum' : 'symbol-struct',
      object: { kind: 'type', scope, schema, name: t.name },
      children:
        t.kind === 'enum' || t.kind === 'composite'
          ? t.details.map((value, i) => ({
              type: 'leaf' as const,
              id: `type:${base}/${t.name}/${i}`,
              label: value,
              icon: t.kind === 'enum' ? 'symbol-enum-member' : 'symbol-field',
            }))
          : undefined,
    }));

    return [
      ...folder('tables', 'Tables', 'table', tableNodes('table'), true),
      ...folder('views', 'Views', 'eye', tableNodes('view')),
      ...folder('matviews', 'Materialized Views', 'layers', tableNodes('materializedView')),
      ...folder('foreign', 'Foreign Tables', 'link-external', tableNodes('foreignTable')),
      ...folder('routines', 'Functions', 'symbol-method', routines),
      ...folder('sequences', 'Sequences', 'symbol-number', sequences),
      ...folder('types', 'Types', 'symbol-enum', types),
    ];
  }

  private connectionItem(config: ConnectionConfig): vscode.TreeItem {
    const connected = this.manager.isConnected(config.id);
    const item = new vscode.TreeItem(config.name, vscode.TreeItemCollapsibleState.Collapsed);
    item.id = `connection:${config.id}:${connected ? 'on' : 'off'}`;
    item.description = [
      DIALECT_LABEL[config.dialect],
      config.environment !== 'none' ? ENV_LABEL[config.environment] : '',
      config.readOnly ? 'read-only' : '',
      connected ? '●' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    item.tooltip = `${describeConnection(config)}${config.environment !== 'none' ? `\nEnvironment: ${config.environment}` : ''}${config.readOnly ? '\nRead-only' : ''}${connected ? '\nConnected' : ''}`;
    item.iconPath = this.connectionIcon(config, connected);
    item.contextValue = connected ? 'connection.connected' : 'connection.disconnected';
    return item;
  }

  /** The database's own logo: full colour when connected, faded when not. */
  private connectionIcon(config: ConnectionConfig, connected: boolean): vscode.TreeItem['iconPath'] {
    const base = this.extensionUri;
    if (!base) {
      const color = ENV_COLOR[config.environment] ?? (connected ? 'testing.iconPassed' : undefined);
      return new vscode.ThemeIcon(config.readOnly ? 'lock' : 'server', color ? new vscode.ThemeColor(color) : undefined);
    }
    const file = (theme: 'light' | 'dark'): vscode.Uri =>
      vscode.Uri.joinPath(base, 'media', 'db', `${config.dialect}-${theme}-${connected ? 'on' : 'off'}.svg`);
    return { light: file('light'), dark: file('dark') };
  }
}
