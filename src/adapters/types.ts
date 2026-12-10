import type { ColumnInfo, Dialect, QueryResult, SqlStatement, TableRef, CellValue } from '../shared/types';

export interface TableInfo {
  readonly schema: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
}

export interface QueryOptions {
  /** Rows kept from the result; extra rows are dropped and `truncated` is set. */
  readonly maxRows: number;
  /** Aborting cancels the statement on the server. */
  readonly signal?: AbortSignal;
  /** Cancels the statement after this long. 0 or unset means no limit. */
  readonly timeoutMs?: number;
}

/**
 * One live connection to one database server or file.
 * Implementations convert every value to a JSON-safe CellValue.
 */
export interface DatabaseAdapter {
  readonly dialect: Dialect;
  connect(): Promise<void>;
  close(): Promise<void>;
  /** False once the connection has dropped or been closed; the manager then reconnects. */
  isAlive(): boolean;
  /** Postgres schemas, MySQL databases, or ["main"] for SQLite. */
  listSchemas(): Promise<string[]>;
  listTables(schema: string): Promise<TableInfo[]>;
  listColumns(table: TableRef): Promise<ColumnInfo[]>;
  query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult>;
  /** Runs all statements in one transaction; rolls back on the first failure. Returns total affected rows. */
  executeInTransaction(statements: readonly SqlStatement[]): Promise<number>;
}

/** Host and port the driver should dial; may point at a local SSH tunnel. */
export interface NetworkTarget {
  readonly host: string;
  readonly port: number;
}
