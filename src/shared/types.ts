/**
 * Types shared by the extension host and the results webview.
 * Everything here must be plain JSON so it can cross postMessage.
 */

export type Dialect = 'postgres' | 'mysql' | 'sqlite' | 'duckdb';

/** A single cell as it travels between host and webview. */
export type CellValue = string | number | boolean | null;

export interface ColumnInfo {
  readonly name: string;
  readonly dataType: string;
  readonly nullable: boolean;
  readonly isPrimaryKey: boolean;
  readonly defaultValue: string | null;
  /** Allowed values of an enum (or MySQL SET) column, in order. */
  readonly enumValues?: readonly string[];
  /** MySQL SET: several of the enum values, comma separated. */
  readonly multiValue?: boolean;
  /** Computed from other columns (GENERATED ALWAYS AS ...); it cannot be written. */
  readonly generated?: boolean;
}

/** Identifies a table. `schema` is the Postgres schema, MySQL database, DuckDB schema, or SQLite "main". */
export interface TableRef {
  readonly schema: string;
  readonly name: string;
}

export interface QueryResult {
  readonly sql: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
  /** Rows affected by INSERT/UPDATE/DELETE, when the driver reports it. */
  readonly affectedRows: number | null;
  /** True when more rows existed than were kept. */
  readonly truncated: boolean;
  readonly durationMs: number;
}

export type RowEdit =
  | {
      readonly kind: 'update';
      readonly key: Readonly<Record<string, CellValue>>;
      readonly changes: Readonly<Record<string, CellValue>>;
      /** Columns set to their DEFAULT (the SQL keyword, not a value). Not supported on SQLite. */
      readonly defaults?: readonly string[];
      /**
       * The values of the changed cells as they were loaded. When present, the update only
       * applies if the row still holds them, so a concurrent change is detected instead of overwritten.
       */
      readonly expected?: Readonly<Record<string, CellValue>>;
    }
  | { readonly kind: 'insert'; readonly values: Readonly<Record<string, CellValue>> }
  | { readonly kind: 'delete'; readonly key: Readonly<Record<string, CellValue>> };

export interface SqlStatement {
  readonly sql: string;
  readonly params: readonly CellValue[];
  /**
   * Set for edits addressed to one existing row. If the statement changes no rows,
   * the row was changed or deleted by someone else and the whole transaction is rolled back.
   */
  readonly mustAffectRow?: boolean;
}

/** A message the server sent while a statement ran: a PostgreSQL notice, or a MySQL warning or note. */
export interface ServerMessage {
  /** As the server reports it, e.g. NOTICE, WARNING, INFO (PostgreSQL) or Note, Warning (MySQL). */
  readonly severity: string;
  /** SQLSTATE (PostgreSQL) or error number (MySQL), when given. */
  readonly code: string | null;
  readonly message: string;
  readonly detail?: string;
  readonly hint?: string;
  /** When it arrived, in milliseconds since the epoch. */
  readonly at: number;
}

/** Everything the server said about a failed statement. Fields the server did not send are left out. */
export interface QueryErrorDetail {
  readonly message: string;
  /** ERROR, FATAL, … (PostgreSQL). */
  readonly severity?: string;
  /** SQLSTATE: PostgreSQL's code, MySQL's sqlState. */
  readonly sqlState?: string;
  /** MySQL error number, e.g. 1064. */
  readonly errno?: number;
  readonly detail?: string;
  readonly hint?: string;
  /** Context lines, e.g. the PL/pgSQL call stack. */
  readonly where?: string;
  /** 1-based character position of the error in the statement, as sent to the server. */
  readonly position?: number;
  /** 1-based line and column of the error in the editor, when it could be mapped. */
  readonly line?: number;
  readonly column?: number;
  readonly schema?: string;
  readonly table?: string;
  readonly columnName?: string;
  readonly constraint?: string;
  readonly dataType?: string;
}

/** Receives rows one at a time instead of keeping them, e.g. to write a result straight to a file. */
export interface RowSink {
  /** Called once, before the first row (or at the end when there are no rows). */
  columns(names: readonly string[]): void | Promise<void>;
  /** A returned promise asks the driver to pause reading until it settles. */
  row(cells: readonly CellValue[]): void | Promise<void>;
}
