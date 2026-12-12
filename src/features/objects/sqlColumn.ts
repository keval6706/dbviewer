/** SQL for columns and indexes. Pure, unit-tested. */
import { qualifiedName, quoteIdent } from '../../sql/dialect';
import type { Dialect, TableRef } from '../../shared/types';
import { qualify } from '../ddl/sqlText';
import { validateSqlFragment } from './names';
import type { DropOptions } from './sqlDatabase';

export interface NewColumn {
  readonly name: string;
  /** Column type as typed or picked, e.g. "varchar(255)". */
  readonly type: string;
  readonly nullable: boolean;
  /** Default expression as typed (e.g. 0, 'text', now()); empty or undefined for none. */
  readonly defaultValue?: string;
}

function checked(dialect: Dialect, fragment: string, what: string): string {
  const problem = validateSqlFragment(dialect, fragment, what);
  if (problem) {
    throw new Error(problem);
  }
  return fragment.trim();
}

export function buildAddColumn(dialect: Dialect, table: TableRef, column: NewColumn): string {
  const type = checked(dialect, column.type, 'type');
  const defaultValue = column.defaultValue?.trim() ? ` DEFAULT ${checked(dialect, column.defaultValue, 'default value')}` : '';
  const notNull = column.nullable ? '' : ' NOT NULL';
  return `ALTER TABLE ${qualifiedName(dialect, table)} ADD COLUMN ${quoteIdent(dialect, column.name)} ${type}${defaultValue}${notNull}`;
}

/** RENAME COLUMN: PostgreSQL, MySQL 8.0+, MariaDB 10.5.2+, SQLite 3.25+ and DuckDB. */
export function buildRenameColumn(dialect: Dialect, table: TableRef, column: string, newName: string): string {
  return `ALTER TABLE ${qualifiedName(dialect, table)} RENAME COLUMN ${quoteIdent(dialect, column)} TO ${quoteIdent(dialect, newName)}`;
}

/** DROP COLUMN: SQLite 3.35+ refuses columns that are indexed, part of a key or used by a view. */
export function buildDropColumn(dialect: Dialect, table: TableRef, column: string, options: DropOptions = {}): string {
  const ifExists = options.ifExists && dialect === 'postgres' ? ' IF EXISTS' : '';
  const cascade = dialect === 'postgres' && options.cascade ? ' CASCADE' : '';
  return `ALTER TABLE ${qualifiedName(dialect, table)} DROP COLUMN${ifExists} ${quoteIdent(dialect, column)}${cascade}`;
}

export interface NewIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export function buildCreateIndex(dialect: Dialect, table: TableRef, index: NewIndex): string {
  if (index.columns.length === 0) {
    throw new Error('Pick at least one column for the index.');
  }
  const unique = index.unique ? 'UNIQUE ' : '';
  const columns = index.columns.map((c) => quoteIdent(dialect, c)).join(', ');
  // PostgreSQL puts the index in the table's schema; SQLite takes the schema on the index name.
  const name = dialect === 'sqlite' ? qualify(dialect, table.schema, index.name) : quoteIdent(dialect, index.name);
  const on = dialect === 'sqlite' ? quoteIdent(dialect, table.name) : qualifiedName(dialect, table);
  return `CREATE ${unique}INDEX ${name} ON ${on} (${columns})`;
}

/** Common column types offered in Add Column, per dialect. */
export const COMMON_TYPES: Readonly<Record<Dialect, readonly string[]>> = {
  postgres: ['text', 'varchar(255)', 'integer', 'bigint', 'numeric(12,2)', 'boolean', 'timestamptz', 'date', 'uuid', 'jsonb', 'bytea', 'double precision'],
  mysql: ['VARCHAR(255)', 'TEXT', 'INT', 'BIGINT', 'DECIMAL(12,2)', 'TINYINT(1)', 'DATETIME', 'TIMESTAMP', 'DATE', 'JSON', 'BLOB', 'DOUBLE'],
  sqlite: ['TEXT', 'INTEGER', 'REAL', 'NUMERIC', 'BLOB'],
  duckdb: ['VARCHAR', 'INTEGER', 'BIGINT', 'DOUBLE', 'DECIMAL(12,2)', 'BOOLEAN', 'TIMESTAMP', 'TIMESTAMPTZ', 'DATE', 'UUID', 'JSON', 'BLOB', 'VARCHAR[]'],
};
