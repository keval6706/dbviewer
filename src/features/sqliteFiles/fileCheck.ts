/** Tells a SQLite database file apart from other files by its 16-byte header. */
import { isDuckDbHeader } from '../../duckdb/header';
import { isSqliteHeader, SQLITE_MAGIC } from '../monitor/sqliteHeader';

/** Bytes to read from the start of a file to recognise it. */
export const HEADER_PROBE_BYTES = SQLITE_MAGIC.length;

export type FileKind = 'sqlite' | 'duckdb' | 'empty' | 'notSqlite';

/** Classifies a file from its first bytes and its size on disk. */
export function classifyFile(header: Uint8Array, size: number): FileKind {
  if (size === 0) return 'empty';
  if (isSqliteHeader(header)) return 'sqlite';
  return isDuckDbHeader(header) ? 'duckdb' : 'notSqlite';
}

/** The message shown in place of the overview for a file that is not a database. */
export function notDatabaseMessage(kind: Exclude<FileKind, 'sqlite'>): string {
  if (kind === 'duckdb') return 'This file is a DuckDB database, not a SQLite database.';
  return kind === 'empty' ? "This file isn't a SQLite database: it is empty." : "This file isn't a SQLite database.";
}
