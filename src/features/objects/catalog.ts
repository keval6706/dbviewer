/** Small catalog lookups object commands need before they can build their SQL. */
import type { DatabaseAdapter } from '../../adapters/types';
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

/** The CREATE TABLE statement SQLite stored for a table. */
export async function sqliteCreateSql(adapter: DatabaseAdapter, table: TableRef): Promise<string> {
  const [value] = await column(adapter, `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, [table.name]);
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
