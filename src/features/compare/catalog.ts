/**
 * Catalog lookups for the compare panel: what the Select boxes list, and checks that a
 * selection from the webview names a saved connection and a table that really exists.
 */
import type { DatabaseAdapter } from '../../adapters/types';
import type { ConnectionManager } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import type { ConnectionStore } from '../../connections/store';
import type { CompareColumn, CompareConnection, OptionLevel, TableSelection } from '../../shared/compareProtocol';
import type { ColumnInfo, TableRef } from '../../shared/types';
import { isBinaryType } from './values';

/** Compare reads on its own session so a long compare does not hold up the user's other tabs. */
const CHANNEL = 'compare';

export interface ResolvedTable {
  readonly config: ConnectionConfig;
  readonly adapter: DatabaseAdapter;
  readonly table: TableRef;
  readonly columns: readonly ColumnInfo[];
  readonly selection: TableSelection;
}

export function listConnections(store: ConnectionStore): CompareConnection[] {
  return store.list().map((c) => ({ id: c.id, name: c.name, dialect: c.dialect, environment: c.environment, readOnly: c.readOnly }));
}

export class CompareCatalog {
  /** Sessions opened on the compare channel, closed with the panel. */
  private readonly opened = new Map<string, { id: string; database: string | undefined }>();

  constructor(
    private readonly manager: ConnectionManager,
    private readonly store: ConnectionStore,
  ) {}

  config(connectionId: string): ConnectionConfig {
    const config = this.store.get(connectionId);
    if (!config) throw new Error('That connection no longer exists. Choose another one.');
    return config;
  }

  async adapter(connectionId: string, database: string | null): Promise<DatabaseAdapter> {
    const config = this.config(connectionId);
    const db = config.dialect === 'postgres' ? (database ?? undefined) : undefined;
    // SQLite loads the whole file per session, so it shares the normal session instead.
    if (config.dialect === 'sqlite') return this.manager.adapter(connectionId, db);
    this.opened.set(`${connectionId}\0${db ?? ''}`, { id: connectionId, database: db });
    return this.manager.adapter(connectionId, db, CHANNEL);
  }

  async listOptions(level: OptionLevel, connectionId: string, database: string | null, schema: string | null): Promise<string[]> {
    const config = this.config(connectionId);
    if (level === 'databases') {
      if (config.dialect !== 'postgres') return [];
      return (await this.manager.adapter(connectionId)).listDatabases();
    }
    const adapter = await this.adapter(connectionId, database);
    if (level === 'schemas') return adapter.listSchemas();
    if (!schema) throw new Error('Choose a schema first');
    return (await adapter.listTables(schema)).map((t) => t.name);
  }

  /** Checks the selection against the catalog and loads the table's columns. */
  async resolve(selection: TableSelection, what: string): Promise<ResolvedTable> {
    const config = this.config(selection.connectionId);
    const adapter = await this.adapter(selection.connectionId, selection.database);
    const tables = await adapter.listTables(selection.schema);
    const found = tables.find((t) => t.name === selection.table);
    if (!found) throw new Error(`The ${what} table ${selection.schema}.${selection.table} was not found`);
    const table = { schema: found.schema, name: found.name };
    const columns = await adapter.listColumns(table);
    return { config, adapter, table, columns, selection };
  }

  async closeAll(): Promise<void> {
    const sessions = [...this.opened.values()];
    this.opened.clear();
    await Promise.all(sessions.map((s) => this.manager.closeChannel(s.id, s.database, CHANNEL).catch(() => undefined)));
  }
}

export function toCompareColumns(columns: readonly ColumnInfo[]): CompareColumn[] {
  return columns.map((c) => ({ name: c.name, dataType: c.dataType, isPrimaryKey: c.isPrimaryKey, comparable: !isBinaryType(c.dataType) }));
}

export function describeTable(resolved: ResolvedTable): string {
  const db = resolved.selection.database ? `${resolved.selection.database}/` : '';
  return `${resolved.config.name}: ${db}${resolved.table.schema}.${resolved.table.name}`;
}
