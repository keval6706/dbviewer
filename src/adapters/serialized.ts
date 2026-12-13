import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import { QueryCancelledError } from './queryControl';
import type {
  ConstraintInfo,
  DatabaseAdapter,
  ForeignKeyInfo,
  IndexInfo,
  QueryOptions,
  SchemaObjects,
  TableInfo,
  TriggerInfo,
} from './types';

/**
 * Runs one operation at a time on the wrapped adapter.
 * Every panel, editor and autocomplete request shares one database connection, so without this
 * a query from another tab could run inside an edit transaction and be rolled back with it.
 */
export class SerializedAdapter implements DatabaseAdapter {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly inner: DatabaseAdapter) {}

  get dialect() {
    return this.inner.dialect;
  }

  connect(): Promise<void> {
    return this.inner.connect();
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  isAlive(): boolean {
    return this.inner.isAlive();
  }

  listSchemas(): Promise<string[]> {
    return this.enqueue(() => this.inner.listSchemas());
  }

  listTables(schema: string): Promise<TableInfo[]> {
    return this.enqueue(() => this.inner.listTables(schema));
  }

  listColumns(table: TableRef): Promise<ColumnInfo[]> {
    return this.enqueue(() => this.inner.listColumns(table));
  }

  listDatabases(): Promise<string[]> {
    return this.enqueue(() => this.inner.listDatabases());
  }

  listSchemaObjects(schema: string): Promise<SchemaObjects> {
    return this.enqueue(() => this.inner.listSchemaObjects(schema));
  }

  listIndexes(table: TableRef): Promise<IndexInfo[]> {
    return this.enqueue(() => this.inner.listIndexes(table));
  }

  listForeignKeys(table: TableRef): Promise<ForeignKeyInfo[]> {
    return this.enqueue(() => this.inner.listForeignKeys(table));
  }

  listConstraints(table: TableRef): Promise<ConstraintInfo[]> {
    return this.enqueue(() => this.inner.listConstraints(table));
  }

  listTriggers(table: TableRef): Promise<TriggerInfo[]> {
    return this.enqueue(() => this.inner.listTriggers(table));
  }

  query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    let started = false;
    const run = this.enqueue(() => {
      // Cancelled while waiting its turn: never start it.
      if (options.signal?.aborted) {
        throw new QueryCancelledError();
      }
      started = true;
      return this.inner.query(sql, params, options);
    });
    const signal = options.signal;
    if (!signal) {
      return run;
    }
    // Answer a cancel at once while the query is still queued behind other work. Once it has
    // started, the adapter cancels it on the server and reports the outcome itself.
    return new Promise<QueryResult>((resolve, reject) => {
      const onAbort = () => {
        if (!started) reject(new QueryCancelledError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      run.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    return this.enqueue(() => this.inner.executeInTransaction(statements));
  }

  writeParquet(sql: string, params: readonly CellValue[], filePath: string, signal?: AbortSignal): Promise<number> {
    return this.enqueue(async () => {
      if (!this.inner.writeParquet) throw new Error('Parquet files can be written from DuckDB connections only.');
      return this.inner.writeParquet(sql, params, filePath, signal);
    });
  }

  /** Other databases do not read local files that a query names. */
  readsFile(sql: string, params: readonly CellValue[], filePath: string): Promise<boolean> {
    return this.enqueue(async () => (await this.inner.readsFile?.(sql, params, filePath)) ?? false);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    // Keep the chain going whether this task succeeds or fails.
    this.tail = run.catch(() => undefined);
    return run;
  }
}
