import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import type { DatabaseAdapter, QueryOptions, TableInfo } from './types';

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

  query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    return this.enqueue(() => this.inner.query(sql, params, options));
  }

  executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    return this.enqueue(() => this.inner.executeInTransaction(statements));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    // Keep the chain going whether this task succeeds or fails.
    this.tail = run.catch(() => undefined);
    return run;
  }
}
