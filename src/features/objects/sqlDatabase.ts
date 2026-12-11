/** SQL for databases and schemas. Pure, unit-tested; every name is quoted with quoteIdent. */
import { quoteIdent } from '../../sql/dialect';
import type { Dialect } from '../../shared/types';
import { sqlLiteral } from '../ddl/sqlText';
import { validateOptionWord } from './names';
import { UnsupportedError } from './unsupported';

export interface CreateDatabaseOptions {
  readonly name: string;
  /** PostgreSQL: role that owns the new database. */
  readonly owner?: string;
  /** PostgreSQL: database to copy, e.g. template0. */
  readonly template?: string;
  /** PostgreSQL: encoding name, e.g. UTF8. */
  readonly encoding?: string;
  /** MySQL: default character set, e.g. utf8mb4. */
  readonly charset?: string;
  /** MySQL: default collation, e.g. utf8mb4_0900_ai_ci. */
  readonly collation?: string;
}

function optionWord(value: string, what: string): string {
  const problem = validateOptionWord(value);
  if (problem) {
    throw new Error(`Invalid ${what} "${value}": ${problem}`);
  }
  return value;
}

export function buildCreateDatabase(dialect: Dialect, options: CreateDatabaseOptions): string {
  if (dialect === 'sqlite') {
    throw new UnsupportedError('A SQLite database is a file. Add a new SQLite connection with a new file path to create one.');
  }
  const parts = [`CREATE DATABASE ${quoteIdent(dialect, options.name)}`];
  if (dialect === 'postgres') {
    if (options.owner) parts.push(`OWNER ${quoteIdent(dialect, options.owner)}`);
    if (options.template) parts.push(`TEMPLATE ${quoteIdent(dialect, options.template)}`);
    if (options.encoding) parts.push(`ENCODING ${sqlLiteral(dialect, optionWord(options.encoding, 'encoding'))}`);
  } else {
    if (options.charset) parts.push(`CHARACTER SET ${optionWord(options.charset, 'character set')}`);
    if (options.collation) parts.push(`COLLATE ${optionWord(options.collation, 'collation')}`);
  }
  return parts.join(' ');
}

export function buildRenameDatabase(dialect: Dialect, name: string, newName: string): string {
  if (dialect !== 'postgres') {
    throw new UnsupportedError(
      dialect === 'mysql'
        ? 'MySQL cannot rename a database. Create a new one and move the tables with RENAME TABLE instead.'
        : 'A SQLite database is a file; rename the file instead.',
    );
  }
  return `ALTER DATABASE ${quoteIdent(dialect, name)} RENAME TO ${quoteIdent(dialect, newName)}`;
}

export interface DropDatabaseOptions {
  /** PostgreSQL 13+: disconnects other sessions first (WITH (FORCE)). */
  readonly force?: boolean;
  readonly ifExists?: boolean;
}

export function buildDropDatabase(dialect: Dialect, name: string, options: DropDatabaseOptions = {}): string {
  if (dialect === 'sqlite') {
    throw new UnsupportedError('A SQLite database is a file; delete the file instead.');
  }
  const ifExists = options.ifExists ? ' IF EXISTS' : '';
  const force = dialect === 'postgres' && options.force ? ' WITH (FORCE)' : '';
  return `DROP DATABASE${ifExists} ${quoteIdent(dialect, name)}${force}`;
}

function requirePostgres(dialect: Dialect, what: string): void {
  if (dialect !== 'postgres') {
    throw new UnsupportedError(
      dialect === 'mysql' ? `In MySQL a schema is a database; use the database commands to ${what}.` : `SQLite has no schemas to ${what}.`,
    );
  }
}

export function buildCreateSchema(dialect: Dialect, name: string, owner?: string): string {
  requirePostgres(dialect, 'create');
  return `CREATE SCHEMA ${quoteIdent(dialect, name)}${owner ? ` AUTHORIZATION ${quoteIdent(dialect, owner)}` : ''}`;
}

export function buildRenameSchema(dialect: Dialect, name: string, newName: string): string {
  requirePostgres(dialect, 'rename');
  return `ALTER SCHEMA ${quoteIdent(dialect, name)} RENAME TO ${quoteIdent(dialect, newName)}`;
}

export interface DropOptions {
  /** PostgreSQL: also drop everything that depends on the object. */
  readonly cascade?: boolean;
  readonly ifExists?: boolean;
}

export function buildDropSchema(dialect: Dialect, name: string, options: DropOptions = {}): string {
  requirePostgres(dialect, 'drop');
  return `DROP SCHEMA${options.ifExists ? ' IF EXISTS' : ''} ${quoteIdent(dialect, name)}${options.cascade ? ' CASCADE' : ' RESTRICT'}`;
}
