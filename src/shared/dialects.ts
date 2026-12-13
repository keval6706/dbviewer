/** Facts about the supported databases, shared by the extension host and the webviews. */
import type { Dialect } from './types';

export const DIALECTS: readonly Dialect[] = ['postgres', 'mysql', 'sqlite', 'duckdb'];

export const DIALECT_NAME: Readonly<Record<Dialect, string>> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
};

/** Databases that are a local file: no host, login, password or SSH tunnel. */
export type FileDialect = Extract<Dialect, 'sqlite' | 'duckdb'>;
/** Databases reached over the network. */
export type ServerDialect = Exclude<Dialect, FileDialect>;

const IS_FILE: Readonly<Record<Dialect, boolean>> = { postgres: false, mysql: false, sqlite: true, duckdb: true };

export function isFileDialect(dialect: Dialect): dialect is FileDialect {
  return IS_FILE[dialect];
}

/** Their tree starts at the schema `main`, which generated SQL leaves out. */
export function hasMainSchema(dialect: Dialect): boolean {
  return IS_FILE[dialect];
}

/**
 * Put in the `default` of a switch over dialects: adding a dialect then fails to compile until the
 * switch makes a deliberate choice, instead of silently using another dialect's branch.
 */
export function assertNever(dialect: never): never {
  throw new Error(`Unsupported database type: ${String(dialect)}`);
}
