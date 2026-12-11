import type { Dialect, TableRef } from '../shared/types';
import type { FkEdge } from './joinConditions';
import type { SchemaCache } from './schemaCache';
import type { ScopedRef } from './sqlScope';
import type { StarSource } from './starExpansion';

export interface CatalogScope {
  readonly connectionId: string;
  readonly database: string | undefined;
  readonly dialect: Dialect;
  /** Schema of unqualified names: `public`, the MySQL database, or SQLite `main`. */
  readonly defaultSchema: string;
}

/** The schema unqualified names resolve to for a connection. */
export function defaultSchemaFor(dialect: Dialect, database: string): string {
  if (dialect === 'postgres') return 'public';
  if (dialect === 'mysql') return database;
  return 'main';
}

const isQuoted = (raw: string | null): boolean => !!raw && /^["`[]/.test(raw);

/** Catalog lookups for completion, all through the per-connection SchemaCache. Lookups that fail give empty results. */
export class CompletionCatalog {
  constructor(
    private readonly cache: SchemaCache,
    readonly scope: CatalogScope,
  ) {}

  /** The catalog table a query table names, matching case as the database would. Null for derived tables and CTEs. */
  async resolve(ref: ScopedRef): Promise<TableRef | null> {
    if (ref.kind !== 'table') return null;
    const schema = ref.schema ?? this.scope.defaultSchema;
    const tables = await this.cache.tables(this.scope.connectionId, this.scope.database, schema).catch(() => []);
    const exact = tables.find((t) => t.name === ref.table);
    const loose = isQuoted(ref.tableRaw) ? undefined : tables.find((t) => t.name.toLowerCase() === ref.table.toLowerCase());
    const found = exact ?? loose;
    return found ? { schema: found.schema || schema, name: found.name } : { schema, name: ref.table };
  }

  async columnNames(ref: ScopedRef): Promise<string[]> {
    const table = await this.resolve(ref);
    if (!table) return [];
    const columns = await this.cache.columns(this.scope.connectionId, this.scope.database, table.schema, table.name).catch(() => []);
    return columns.map((c) => c.name);
  }

  async starSources(refs: readonly ScopedRef[]): Promise<StarSource[]> {
    return Promise.all(refs.map(async (ref) => ({ ref, columns: await this.columnNames(ref) })));
  }

  /** Foreign keys declared on the tables (outgoing), and with `incoming` also those referencing them. */
  async edges(refs: readonly ScopedRef[], incoming: boolean): Promise<FkEdge[]> {
    const tables = (await Promise.all(refs.map((r) => this.resolve(r)))).filter((t): t is TableRef => t !== null);
    const lists = await Promise.all(tables.map((t) => this.edgesOf(t, incoming)));
    const seen = new Set<string>();
    return lists.flat().filter((e) => {
      const key = JSON.stringify([e.childSchema, e.childTable, e.name]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private async edgesOf(table: TableRef, incoming: boolean): Promise<FkEdge[]> {
    const { connectionId, database } = this.scope;
    const outgoing = (await this.cache.foreignKeys(connectionId, database, table.schema, table.name).catch(() => [])).map(
      (fk): FkEdge => ({
        name: fk.name,
        childSchema: table.schema,
        childTable: table.name,
        columns: fk.columns,
        parentSchema: fk.refSchema || table.schema,
        parentTable: fk.refTable,
        refColumns: fk.refColumns,
      }),
    );
    if (!incoming) return outgoing;
    const referencing = (await this.cache.referencingKeys(connectionId, database, table.schema, table.name).catch(() => [])).map(
      (key): FkEdge => ({
        name: key.name,
        childSchema: key.schema,
        childTable: key.table,
        columns: key.columns,
        parentSchema: table.schema,
        parentTable: table.name,
        refColumns: key.refColumns,
      }),
    );
    return [...outgoing, ...referencing];
  }
}
