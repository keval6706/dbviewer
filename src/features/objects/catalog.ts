/** Small catalog lookups object commands need before they can build their SQL. */
import type { DatabaseAdapter } from '../../adapters/types';
import { assertNever } from '../../shared/dialects';
import type { CellValue, TableRef } from '../../shared/types';

const OPTIONS = { maxRows: 10_000 };

async function column(adapter: DatabaseAdapter, sql: string, params: readonly CellValue[]): Promise<CellValue[]> {
  const result = await adapter.query(sql, params, OPTIONS);
  return result.rows.map((row) => row[0] ?? null);
}

/** e.g. 160004 for PostgreSQL 16.4. */
export async function pgServerVersion(adapter: DatabaseAdapter): Promise<number> {
  const [value] = await column(adapter, `SELECT current_setting('server_version_num')`, []);
  return Number(value ?? 0);
}

/** Sessions connected to `database`, other than the one asking. */
export async function pgOtherSessions(adapter: DatabaseAdapter, database: string): Promise<number> {
  const [value] = await column(adapter, `SELECT count(*) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [database]);
  return Number(value ?? 0);
}

/** True when a PostgreSQL type is a domain (dropped and renamed with DOMAIN). */
export async function pgIsDomain(adapter: DatabaseAdapter, schema: string, name: string): Promise<boolean> {
  const [value] = await column(
    adapter,
    `SELECT t.typtype::text FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 AND t.typname = $2`,
    [schema, name],
  );
  return value === 'd';
}

/** Columns that accept inserted values, in table order: generated columns are left out. */
export async function insertableColumns(adapter: DatabaseAdapter, table: TableRef): Promise<string[]> {
  if (adapter.dialect === 'sqlite') {
    // hidden: 0 normal, 1 hidden (virtual tables), 2/3 generated.
    return (await column(adapter, `SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid`, [table.name])).map(String);
  }
  if (adapter.dialect === 'duckdb') {
    return (
      await column(
        adapter,
        `SELECT column_name FROM duckdb_columns()
         WHERE database_name = current_database() AND schema_name = $1 AND table_name = $2 AND NOT is_generated ORDER BY column_index`,
        [table.schema, table.name],
      )
    ).map(String);
  }
  if (adapter.dialect === 'mysql') {
    return (
      await column(
        adapter,
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%VIRTUAL GENERATED%'
           AND EXTRA NOT LIKE '%STORED GENERATED%' AND EXTRA NOT LIKE '%PERSISTENT GENERATED%'
         ORDER BY ORDINAL_POSITION`,
        [table.schema, table.name],
      )
    ).map(String);
  }
  return (
    await column(
      adapter,
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
      [table.schema, table.name],
    )
  ).map(String);
}

/**
 * Why a table must not be renamed, or undefined. DuckDB (2.0) renames a table with foreign keys, but
 * the tables they point at keep looking for the old name, and changing those then fails.
 */
export async function renameProblem(adapter: DatabaseAdapter, table: TableRef): Promise<string | undefined> {
  if (adapter.dialect !== 'duckdb') return undefined;
  const keys = await adapter.listForeignKeys(table);
  return keys.length === 0
    ? undefined
    : `${table.name} has a foreign key to ${keys[0].refTable}. DuckDB would lose track of it when the table is renamed, and changes to ${keys[0].refTable} would fail. ` +
        'Create a table with the new name and copy the rows instead.';
}

/** PostgreSQL identity columns of a table. */
export async function pgIdentityColumns(adapter: DatabaseAdapter, table: TableRef): Promise<string[]> {
  return (
    await column(
      adapter,
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2 AND is_identity = 'YES' ORDER BY ordinal_position`,
      [table.schema, table.name],
    )
  ).map(String);
}

function createSqlQuery(adapter: DatabaseAdapter, table: TableRef): { sql: string; params: CellValue[] } | undefined {
  switch (adapter.dialect) {
    case 'postgres':
    case 'mysql':
      return undefined;
    case 'sqlite':
      return { sql: `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, params: [table.name] };
    case 'duckdb':
      return {
        sql: `SELECT sql FROM duckdb_tables() WHERE database_name = current_database() AND schema_name = $1 AND table_name = $2`,
        params: [table.schema, table.name],
      };
    default:
      return assertNever(adapter.dialect);
  }
}

/** The CREATE TABLE statement SQLite and DuckDB keep for a table; undefined on databases that copy tables themselves. */
export async function catalogCreateSql(adapter: DatabaseAdapter, table: TableRef): Promise<string | undefined> {
  const query = createSqlQuery(adapter, table);
  if (!query) return undefined;
  const [value] = await column(adapter, query.sql, query.params);
  if (typeof value !== 'string' || !value) {
    throw new Error(`Could not read the definition of ${table.name}.`);
  }
  return value;
}

/** True when the SQLite table has an AUTOINCREMENT counter to reset. */
export async function sqliteHasSequence(adapter: DatabaseAdapter, table: TableRef): Promise<boolean> {
  const [exists] = await column(adapter, `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`, []);
  if (!Number(exists)) return false;
  const [count] = await column(adapter, `SELECT count(*) FROM sqlite_sequence WHERE name = ?`, [table.name]);
  return Number(count) > 0;
}
