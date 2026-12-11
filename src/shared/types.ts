/**
 * Types shared by the extension host and the results webview.
 * Everything here must be plain JSON so it can cross postMessage.
 */

export type Dialect = 'postgres' | 'mysql' | 'sqlite';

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

/** Identifies a table. `schema` is the Postgres schema, MySQL database, or SQLite "main". */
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
