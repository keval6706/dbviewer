/** SQL for tables, views and materialized views. Pure, unit-tested. */
import type { TableKind } from '../../adapters/types';
import { qualifiedName, quoteIdent } from '../../sql/dialect';
import { assertNever, DIALECT_NAME } from '../../shared/dialects';
import type { Dialect, TableRef } from '../../shared/types';
import { sqlLiteral } from '../ddl/sqlText';
import type { DropOptions } from './sqlDatabase';
import { UnsupportedError } from './unsupported';

const PG_KEYWORD: Readonly<Record<TableKind, string>> = {
  table: 'TABLE',
  view: 'VIEW',
  materializedView: 'MATERIALIZED VIEW',
  foreignTable: 'FOREIGN TABLE',
};

/** Human label of a relation kind, e.g. "materialized view". */
export const KIND_LABEL: Readonly<Record<TableKind, string>> = {
  table: 'table',
  view: 'view',
  materializedView: 'materialized view',
  foreignTable: 'foreign table',
};

function keyword(dialect: Dialect, kind: TableKind): string {
  if (dialect === 'postgres') return PG_KEYWORD[kind];
  if (kind === 'view') return 'VIEW';
  if (kind === 'table') return 'TABLE';
  throw new UnsupportedError(`${DIALECT_NAME[dialect]} has no ${KIND_LABEL[kind]}s.`);
}

export function buildRenameRelation(dialect: Dialect, kind: TableKind, table: TableRef, newName: string): string {
  const word = keyword(dialect, kind);
  if (dialect === 'mysql') {
    // RENAME TABLE also renames views; keep the object in its database.
    return `RENAME TABLE ${qualifiedName(dialect, table)} TO ${qualifiedName(dialect, { schema: table.schema, name: newName })}`;
  }
  if (dialect === 'sqlite' && kind !== 'table') {
    throw new UnsupportedError('SQLite cannot rename a view. Drop it and create it again with the new name (Show CREATE Statement gives the definition).');
  }
  return `ALTER ${word} ${qualifiedName(dialect, table)} RENAME TO ${quoteIdent(dialect, newName)}`;
}

export function buildDropRelation(dialect: Dialect, kind: TableKind, table: TableRef, options: DropOptions = {}): string {
  const word = keyword(dialect, kind);
  const ifExists = options.ifExists ? ' IF EXISTS' : '';
  const cascade = dialect === 'postgres' && options.cascade ? ' CASCADE' : '';
  return `DROP ${word}${ifExists} ${qualifiedName(dialect, table)}${cascade}`;
}

export interface TruncateOptions {
  /** PostgreSQL: reset sequences owned by the table's columns. */
  readonly restartIdentity?: boolean;
  /** PostgreSQL: also empty tables that have foreign keys to this one. */
  readonly cascade?: boolean;
  /** SQLite: also reset the AUTOINCREMENT counter in sqlite_sequence. */
  readonly resetSequence?: boolean;
}

/** Empties a table. SQLite has no TRUNCATE, so it uses DELETE FROM (and resets the AUTOINCREMENT counter if asked). */
export function buildTruncate(dialect: Dialect, table: TableRef, options: TruncateOptions = {}): readonly string[] {
  if (dialect === 'sqlite') {
    const remove = `DELETE FROM ${qualifiedName(dialect, table)}`;
    return options.resetSequence ? [remove, `DELETE FROM sqlite_sequence WHERE name = ${sqlLiteral(dialect, table.name)}`] : [remove];
  }
  if (dialect === 'mysql') {
    return [`TRUNCATE TABLE ${qualifiedName(dialect, table)}`];
  }
  const restart = options.restartIdentity ? ' RESTART IDENTITY' : '';
  return [`TRUNCATE TABLE ${qualifiedName(dialect, table)}${restart}${options.cascade ? ' CASCADE' : ''}`];
}

export function buildRefreshMaterializedView(dialect: Dialect, view: TableRef, concurrently: boolean): string {
  if (dialect !== 'postgres') {
    throw new UnsupportedError('Only PostgreSQL has materialized views.');
  }
  return `REFRESH MATERIALIZED VIEW${concurrently ? ' CONCURRENTLY' : ''} ${qualifiedName(dialect, view)}`;
}

/** Statement that copies the rows of `source` into `target`, naming the columns so generated columns are skipped. */
function buildCopyRows(dialect: Dialect, source: TableRef, target: TableRef, columns: readonly string[]): string {
  if (columns.length === 0) {
    throw new Error('The table has no columns that can be copied.');
  }
  const list = columns.map((c) => quoteIdent(dialect, c)).join(', ');
  // OVERRIDING SYSTEM VALUE lets PostgreSQL copy GENERATED ALWAYS identity values as they are.
  const overriding = dialect === 'postgres' ? ' OVERRIDING SYSTEM VALUE' : '';
  return `INSERT INTO ${qualifiedName(dialect, target)} (${list})${overriding} SELECT ${list} FROM ${qualifiedName(dialect, source)}`;
}

export interface DuplicateOptions {
  readonly newName: string;
  readonly withData: boolean;
  /** Columns to copy when withData is set: every column except generated ones. */
  readonly columns?: readonly string[];
  /** PostgreSQL: identity columns, whose new sequences are moved past the copied values. */
  readonly identityColumns?: readonly string[];
  /** SQLite and DuckDB: the CREATE TABLE statement the catalog keeps. */
  readonly createSql?: string;
}

function buildCreateCopy(dialect: Dialect, source: TableRef, target: TableRef, createSql: string): string {
  switch (dialect) {
    case 'postgres':
      return `CREATE TABLE ${qualifiedName(dialect, target)} (LIKE ${qualifiedName(dialect, source)} INCLUDING ALL)`;
    case 'mysql':
      return `CREATE TABLE ${qualifiedName(dialect, target)} LIKE ${qualifiedName(dialect, source)}`;
    case 'sqlite':
    case 'duckdb':
      return renameCreateTable(createSql, qualifiedName(dialect, target));
    default:
      return assertNever(dialect);
  }
}

/**
 * Copies a table's structure, and optionally its rows, to a new table in the same schema.
 * - PostgreSQL: CREATE TABLE … (LIKE … INCLUDING ALL) keeps columns, defaults, identity, CHECK/NOT NULL,
 *   indexes (so primary/unique keys), comments and storage; foreign keys and triggers are not copied.
 * - MySQL: CREATE TABLE … LIKE keeps columns, indexes and CHECK constraints; foreign keys and triggers are not copied.
 * - SQLite and DuckDB: the CREATE TABLE statement the catalog keeps with the new name keeps every column and table constraint,
 *   foreign keys included; separate indexes and triggers are not copied.
 */
export function buildDuplicateTable(dialect: Dialect, source: TableRef, options: DuplicateOptions): readonly string[] {
  const target: TableRef = { schema: source.schema, name: options.newName };
  const create = buildCreateCopy(dialect, source, target, options.createSql ?? '');
  if (!options.withData) {
    return [create];
  }
  const copy = buildCopyRows(dialect, source, target, options.columns ?? []);
  const resync = dialect === 'postgres' ? (options.identityColumns ?? []).map((c) => buildPgResyncIdentity(target, c)) : [];
  return [create, copy, ...resync];
}

/** Moves an identity column's sequence past the largest copied value, so the next insert does not collide. */
export function buildPgResyncIdentity(table: TableRef, column: string): string {
  const name = qualifiedName('postgres', table);
  const col = quoteIdent('postgres', column);
  return (
    `SELECT setval(pg_get_serial_sequence(${sqlLiteral('postgres', name)}, ${sqlLiteral('postgres', column)}), ` +
    `COALESCE((SELECT max(${col}) FROM ${name}), 0) + 1, false)`
  );
}

/** Matches CREATE [TEMP] TABLE [IF NOT EXISTS] and the (optionally schema-qualified, quoted) table name. */
const IDENT = String.raw`(?:"(?:[^"]|"")*"|\x60(?:[^\x60]|\x60\x60)*\x60|\[[^\]]*\]|[^\s("\x60\[.]+)`;
const CREATE_TABLE_HEAD = new RegExp(String.raw`^\s*CREATE\s+(?:(?:TEMP|TEMPORARY)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${IDENT}(?:\s*\.\s*${IDENT})?`, 'i');

/** Replaces the table name in a SQLite or DuckDB CREATE TABLE statement with `quotedName`. */
export function renameCreateTable(createSql: string, quotedName: string): string {
  if (!CREATE_TABLE_HEAD.test(createSql)) {
    throw new Error('Could not read the original CREATE TABLE statement of this table.');
  }
  return createSql.replace(CREATE_TABLE_HEAD, `CREATE TABLE ${quotedName}`);
}
