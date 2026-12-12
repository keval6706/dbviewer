/** CREATE TABLE starting points for "New Table". Pure, unit-tested. */
import { qualifiedName } from '../../sql/dialect';
import { hasMainSchema } from '../../shared/dialects';
import type { Dialect, TableRef } from '../../shared/types';
import { commentBlock } from '../ddl/sqlText';

const BODY: Readonly<Record<Dialect, readonly string[]>> = {
  postgres: [
    'id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY',
    'name text NOT NULL',
    'created_at timestamptz NOT NULL DEFAULT now()',
    'updated_at timestamptz NOT NULL DEFAULT now()',
  ],
  mysql: [
    'id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY',
    'name VARCHAR(255) NOT NULL',
    'created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP',
    'updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
  ],
  sqlite: [
    // INTEGER PRIMARY KEY is the rowid: it numbers new rows by itself.
    'id INTEGER PRIMARY KEY',
    'name TEXT NOT NULL',
    'created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP',
    'updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP',
  ],
  duckdb: [
    // DuckDB has no identity columns; numbering rows needs a sequence (DEFAULT nextval('...')).
    'id UUID PRIMARY KEY DEFAULT uuid()',
    'name VARCHAR NOT NULL',
    'created_at TIMESTAMPTZ NOT NULL DEFAULT now()',
    'updated_at TIMESTAMPTZ NOT NULL DEFAULT now()',
  ],
};

const SUFFIX: Readonly<Record<Dialect, string>> = {
  postgres: '',
  mysql: ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  sqlite: '',
  duckdb: '',
};

/** A commented CREATE TABLE for `table`, ready to edit and run. */
export function newTableTemplate(dialect: Dialect, table: TableRef): string {
  const header = commentBlock([
    `New table ${table.schema === 'main' && hasMainSchema(dialect) ? table.name : `${table.schema}.${table.name}`}.`,
    'Edit the columns, then run this file. Read-only and production checks apply as for any query.',
  ]);
  const columns = BODY[dialect].map((line) => `  ${line}`).join(',\n');
  return `${header}\nCREATE TABLE ${qualifiedName(dialect, table)} (\n${columns}\n)${SUFFIX[dialect]};\n`;
}
