import type { DatabaseAdapter } from '../../adapters/types';
import type { ReferencingKey } from '../../shared/protocol';
import { assertNever } from '../../shared/dialects';
import type { CellValue, Dialect, TableRef } from '../../shared/types';

/** Catalog reads are small; a generous cap still protects against pathological schemas. */
const MAX_KEY_COLUMNS = 5_000;
const CATALOG_TIMEOUT_MS = 15_000;

/** One column of a referencing foreign key, as the catalog query returns it. */
export interface ReferencingColumnRow {
  readonly name: string;
  readonly schema: string;
  readonly table: string;
  readonly column: string;
  /** Null on SQLite when the key references the parent's primary key implicitly. */
  readonly refColumn: string | null;
}

const POSTGRES_SQL = `SELECT con.conname::text AS name, n.nspname::text AS child_schema, t.relname::text AS child_table,
       a.attname::text AS child_column, fa.attname::text AS ref_column
FROM pg_constraint con
JOIN pg_class t ON t.oid = con.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_class ft ON ft.oid = con.confrelid
JOIN pg_namespace fn ON fn.oid = ft.relnamespace
CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(attnum, refattnum, ord)
JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
JOIN pg_attribute fa ON fa.attrelid = con.confrelid AND fa.attnum = k.refattnum
WHERE con.contype = 'f' AND con.conparentid = 0 AND fn.nspname = $1 AND ft.relname = $2
ORDER BY n.nspname, t.relname, con.conname, k.ord`;

const MYSQL_SQL = `SELECT CONSTRAINT_NAME AS name, TABLE_SCHEMA AS child_schema, TABLE_NAME AS child_table,
       COLUMN_NAME AS child_column, REFERENCED_COLUMN_NAME AS ref_column
FROM information_schema.KEY_COLUMN_USAGE
WHERE REFERENCED_TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME = ?
ORDER BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`;

// pragma_foreign_key_list is table-valued, so one join scans every table's foreign keys.
const SQLITE_SQL = `SELECT 'fk_' || m.name || '_' || f.id AS name, 'main' AS child_schema, m.name AS child_table,
       f."from" AS child_column, f."to" AS ref_column
FROM sqlite_master m
JOIN pragma_foreign_key_list(m.name) f
WHERE m.type = 'table' AND f."table" = ? COLLATE NOCASE
ORDER BY m.name, f.id, f.seq`;

// Foreign keys stay inside one schema in DuckDB, so the child's schema is the parent's too.
const DUCKDB_SQL = `SELECT constraint_name AS name, schema_name AS child_schema, table_name AS child_table,
       unnest(constraint_column_names) AS child_column, unnest(referenced_column_names) AS ref_column
FROM (SELECT * FROM duckdb_constraints()
      WHERE database_name = current_database() AND constraint_type = 'FOREIGN KEY' AND schema_name = $1 AND referenced_table = $2
      ORDER BY table_name, constraint_name)`;

/** Catalog query listing every foreign-key column that points at `table`, in key order. */
export function referencingKeysQuery(dialect: Dialect, table: TableRef): { sql: string; params: CellValue[] } {
  switch (dialect) {
    case 'postgres':
      return { sql: POSTGRES_SQL, params: [table.schema, table.name] };
    case 'mysql':
      return { sql: MYSQL_SQL, params: [table.schema, table.name] };
    case 'sqlite':
      return { sql: SQLITE_SQL, params: [table.name] };
    case 'duckdb':
      return { sql: DUCKDB_SQL, params: [table.schema, table.name] };
    default:
      return assertNever(dialect);
  }
}

/** Stable id for a key: JSON keeps names with dots or quotes unambiguous. */
export function referencingKeyId(schema: string, table: string, name: string): string {
  return JSON.stringify([schema, table, name]);
}

/**
 * Groups per-column catalog rows into keys. Rows must be ordered by key, then column position.
 * `parentKey` fills implicit references (SQLite "REFERENCES parent" without columns).
 */
export function groupReferencingRows(rows: readonly ReferencingColumnRow[], parentKey: readonly string[]): ReferencingKey[] {
  const byId = new Map<string, ReferencingKey>();
  for (const row of rows) {
    const id = referencingKeyId(row.schema, row.table, row.name);
    const existing = byId.get(id) ?? { id, name: row.name, schema: row.schema, table: row.table, columns: [], refColumns: [] };
    const position = existing.columns.length;
    const refColumn = row.refColumn ?? parentKey[position] ?? '';
    byId.set(id, { ...existing, columns: [...existing.columns, row.column], refColumns: [...existing.refColumns, refColumn] });
  }
  // A key whose referenced column could not be resolved cannot be counted or followed.
  return [...byId.values()].filter((k) => k.refColumns.every((c) => c !== ''));
}

function toRow(cells: readonly CellValue[]): ReferencingColumnRow {
  const [name, schema, table, column, refColumn] = cells;
  return {
    name: String(name),
    schema: String(schema),
    table: String(table),
    column: String(column),
    refColumn: refColumn === null || refColumn === undefined ? null : String(refColumn),
  };
}

/** Foreign keys in any table (including `table` itself) that reference `table`. */
export async function findReferencingKeys(adapter: DatabaseAdapter, table: TableRef): Promise<ReferencingKey[]> {
  const { sql, params } = referencingKeysQuery(adapter.dialect, table);
  const result = await adapter.query(sql, params, { maxRows: MAX_KEY_COLUMNS, timeoutMs: CATALOG_TIMEOUT_MS });
  const rows = result.rows.map(toRow);
  const needsParentKey = rows.some((r) => r.refColumn === null);
  // Only SQLite leaves the referenced columns implicit; they are the parent's key in pk order.
  const parentKey = needsParentKey
    ? (await adapter.query('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk', [table.name], { maxRows: 100 })).rows.map(
        ([name]) => String(name),
      )
    : [];
  return groupReferencingRows(rows, parentKey);
}
