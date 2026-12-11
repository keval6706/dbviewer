/** Catalog lists per connection, loaded once and reused until the tree is refreshed or the connection changes. */
import type { DatabaseAdapter } from '../../adapters/types';
import { schemaEntries, type CatalogEntry, type EntryScope } from './model';

/** Loads every schema's relations, functions and sequences, one statement at a time. */
export async function loadCatalog(adapter: DatabaseAdapter, scope: EntryScope): Promise<CatalogEntry[]> {
  const schemas = await adapter.listSchemas();
  const entries: CatalogEntry[][] = [];
  for (const schema of schemas) {
    const tables = await adapter.listTables(schema);
    const objects = await adapter.listSchemaObjects(schema);
    entries.push(schemaEntries(scope, schema, tables, objects));
  }
  return entries.flat();
}

export type CatalogLoader = (connectionId: string) => Promise<readonly CatalogEntry[]>;

export class CatalogCache {
  private readonly entries = new Map<string, Promise<readonly CatalogEntry[]>>();

  constructor(private readonly loader: CatalogLoader) {}

  /** Whether the connection's catalog is loaded or loading. */
  has(connectionId: string): boolean {
    return this.entries.has(connectionId);
  }

  get(connectionId: string): Promise<readonly CatalogEntry[]> {
    const cached = this.entries.get(connectionId);
    if (cached) return cached;
    const loading = this.loader(connectionId);
    this.entries.set(connectionId, loading);
    // A failed load is forgotten so the next request tries again.
    loading.catch(() => {
      if (this.entries.get(connectionId) === loading) {
        this.entries.delete(connectionId);
      }
    });
    return loading;
  }

  /** Forgets one connection's catalog, or every catalog when no id is given. */
  invalidate(connectionId?: string): void {
    if (connectionId === undefined) {
      this.entries.clear();
    } else {
      this.entries.delete(connectionId);
    }
  }
}
