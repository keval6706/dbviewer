import type { ColumnInfo, Dialect, QueryResult, RowSink, ServerMessage, SqlStatement, TableRef, CellValue } from '../shared/types';

export interface TableInfo {
  readonly schema: string;
  readonly name: string;
  readonly kind: TableKind;
}

export type TableKind = 'table' | 'view' | 'materializedView' | 'foreignTable';

export interface IndexInfo {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
  readonly primary: boolean;
  /** Index method, e.g. btree, gin, hash. Empty when the database does not report it. */
  readonly method: string;
  /** Full definition (CREATE INDEX …) when available. */
  readonly definition: string;
}

export interface ForeignKeyInfo {
  readonly name: string;
  readonly columns: readonly string[];
  readonly refSchema: string;
  readonly refTable: string;
  readonly refColumns: readonly string[];
  readonly onUpdate: string;
  readonly onDelete: string;
}

/** CHECK, UNIQUE and EXCLUDE constraints. Primary and foreign keys are listed elsewhere. */
export interface ConstraintInfo {
  readonly name: string;
  readonly type: 'check' | 'unique' | 'exclude';
  readonly definition: string;
}

export interface TriggerInfo {
  readonly name: string;
  /** e.g. "BEFORE INSERT OR UPDATE". */
  readonly when: string;
  readonly definition: string;
}

export interface RoutineInfo {
  readonly name: string;
  readonly kind: 'function' | 'procedure' | 'aggregate' | 'window';
  /** Argument list, e.g. "(a integer, b text)", empty when unknown. */
  readonly signature: string;
  readonly returns: string;
}

export interface TypeInfo {
  readonly name: string;
  readonly kind: 'enum' | 'domain' | 'composite' | 'range';
  /** Enum labels in order, the domain's base type, or composite attributes. */
  readonly details: readonly string[];
}

/** Objects in a schema other than tables and views. Empty lists where the database has no such thing. */
export interface SchemaObjects {
  readonly routines: readonly RoutineInfo[];
  readonly sequences: readonly string[];
  readonly types: readonly TypeInfo[];
}

export interface QueryOptions {
  /** Rows kept from the result; extra rows are dropped and `truncated` is set. */
  readonly maxRows: number;
  /** Aborting cancels the statement on the server. */
  readonly signal?: AbortSignal;
  /** Cancels the statement after this long. 0 or unset means no limit. */
  readonly timeoutMs?: number;
  /**
   * Called with each notice (PostgreSQL) or warning (MySQL) the statement produces. When unset,
   * MySQL skips the extra SHOW WARNINGS round trip.
   */
  readonly onMessage?: (message: ServerMessage) => void;
  /**
   * Streams every row to this sink instead of keeping them: `maxRows` is ignored, the result has no
   * rows, and only the first result set is streamed. Used to write a whole result to a file.
   */
  readonly sink?: RowSink;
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
  /** Databases on the server that this login can open. SQLite returns ["main"]. */
  listDatabases(): Promise<string[]>;
  listSchemaObjects(schema: string): Promise<SchemaObjects>;
  listIndexes(table: TableRef): Promise<IndexInfo[]>;
  listForeignKeys(table: TableRef): Promise<ForeignKeyInfo[]>;
  listConstraints(table: TableRef): Promise<ConstraintInfo[]>;
  listTriggers(table: TableRef): Promise<TriggerInfo[]>;
  query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult>;
  /** Runs all statements in one transaction; rolls back on the first failure. Returns total affected rows. */
  executeInTransaction(statements: readonly SqlStatement[]): Promise<number>;
  /**
   * DuckDB only: runs one reading query and writes every row to a Parquet file; returns the row count.
   * A failed or cancelled run can leave a partial file behind.
   */
  writeParquet?(sql: string, params: readonly CellValue[], filePath: string, signal?: AbortSignal): Promise<number>;
  /** DuckDB only: whether running the query reads this file, so that an export does not replace it. */
  readsFile?(sql: string, params: readonly CellValue[], filePath: string): Promise<boolean>;
}

/** Host and port the driver should dial; may point at a local SSH tunnel. */
export interface NetworkTarget {
  readonly host: string;
  readonly port: number;
}
