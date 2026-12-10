import type { ConnectionManager } from '../connections/manager';
import type { ColumnInfo } from '../shared/types';
import type { TableInfo } from '../adapters/types';

const TTL_MS = 60_000;

interface Entry<T> {
  readonly at: number;
  readonly value: Promise<T>;
}

/** Caches schema metadata per connection for autocomplete, so typing never waits on the database twice. */
export class SchemaCache {
  private readonly entries = new Map<string, Entry<unknown>>();

  constructor(private readonly manager: ConnectionManager) {
    manager.onDidChange((id) => this.clear(id));
  }

  clear(connectionId?: string): void {
    for (const key of [...this.entries.keys()]) {
      if (!connectionId || key.startsWith(`${connectionId}|`)) {
        this.entries.delete(key);
      }
    }
  }

  schemas(connectionId: string, database?: string): Promise<string[]> {
    return this.cached(`${connectionId}|${database ?? ''}|schemas`, async () =>
      (await this.manager.adapter(connectionId, database)).listSchemas(),
    );
  }

  tables(connectionId: string, database: string | undefined, schema: string): Promise<TableInfo[]> {
    return this.cached(`${connectionId}|${database ?? ''}|tables|${schema}`, async () =>
      (await this.manager.adapter(connectionId, database)).listTables(schema),
    );
  }

  columns(connectionId: string, database: string | undefined, schema: string, table: string): Promise<ColumnInfo[]> {
    return this.cached(`${connectionId}|${database ?? ''}|columns|${schema}|${table}`, async () =>
      (await this.manager.adapter(connectionId, database)).listColumns({ schema, name: table }),
    );
  }

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key) as Entry<T> | undefined;
    if (entry && Date.now() - entry.at < TTL_MS) {
      return entry.value;
    }
    const value = load();
    this.entries.set(key, { at: Date.now(), value });
    // Failed lookups are not cached, so the next keystroke retries.
    value.catch(() => this.entries.delete(key));
    return value;
  }
}
