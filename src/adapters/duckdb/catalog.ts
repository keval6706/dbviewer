/** Catalog queries over duckdb_*() functions, limited to the current database. */
import type { CellValue, ColumnInfo, TableRef } from '../../shared/types';
import type { ConstraintInfo, ForeignKeyInfo, IndexInfo, SchemaObjects, TableInfo, TypeInfo } from '../types';

/** Runs a catalog query; lists arrive as JSON text. */
export type CatalogQuery = (sql: string, params?: readonly CellValue[]) => Promise<readonly (readonly CellValue[])[]>;

const HERE = 'database_name = current_database()';
const ON_TABLE = `${HERE} AND schema_name = $1 AND table_name = $2`;
/** DuckDB supports no other foreign key action. */
const FK_ACTION = 'NO ACTION';
/** DuckDB's only index structure. */
const INDEX_METHOD = 'art';

const text = (value: CellValue | undefined): string => (value === null || value === undefined ? '' : String(value));

function names(value: CellValue | undefined): string[] {
  const parsed: unknown = JSON.parse(text(value) || '[]');
  return Array.isArray(parsed) ? parsed.map((item) => (item === null ? '' : String(item))) : [];
}

/** `"we ird"` → `we ird`; expressions such as `(lower(n))` stay as they are. */
function unquote(name: string): string {
  return /^"(?:[^"]|"")*"$/.test(name) ? name.slice(1, -1).replaceAll('""', '"') : name;
}

/** The labels in a column type such as `ENUM('a', 'it''s')`. */
export function enumLabels(dataType: string): string[] | undefined {
  if (!/^ENUM\s*\(/i.test(dataType)) return undefined;
  return [...dataType.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
}

export async function listSchemas(query: CatalogQuery): Promise<string[]> {
  const rows = await query(
    `SELECT schema_name FROM duckdb_schemas() WHERE ${HERE} AND schema_name NOT IN ('information_schema', 'pg_catalog')
     ORDER BY schema_name <> 'main', schema_name`,
  );
  return rows.map(([name]) => text(name));
}

export async function listTables(query: CatalogQuery, schema: string): Promise<TableInfo[]> {
  const rows = await query(
    `SELECT table_name AS name, 'table' AS kind FROM duckdb_tables() WHERE ${HERE} AND schema_name = $1 AND NOT internal
     UNION ALL
     SELECT view_name, 'view' FROM duckdb_views() WHERE ${HERE} AND schema_name = $1 AND NOT internal
     ORDER BY name`,
    [schema],
  );
  return rows.map(([name, kind]) => ({ schema, name: text(name), kind: kind === 'view' ? 'view' : 'table' }));
}

export async function listColumns(query: CatalogQuery, table: TableRef): Promise<ColumnInfo[]> {
  const keys = await query(`SELECT constraint_column_names FROM duckdb_constraints() WHERE ${ON_TABLE} AND constraint_type = 'PRIMARY KEY'`, [
    table.schema,
    table.name,
  ]);
  const primaryKey = new Set(names(keys[0]?.[0]));
  const rows = await query(
    `SELECT column_name, data_type, is_nullable, column_default, is_generated FROM duckdb_columns() WHERE ${ON_TABLE} ORDER BY column_index`,
    [table.schema, table.name],
  );
  return rows.map(([name, type, nullable, defaultValue, generated]) => {
    const enumValues = enumLabels(text(type));
    return {
      name: text(name),
      dataType: text(type),
      nullable: nullable === true && !primaryKey.has(text(name)),
      isPrimaryKey: primaryKey.has(text(name)),
      defaultValue: defaultValue === null ? null : text(defaultValue),
      ...(enumValues ? { enumValues } : {}),
      ...(generated === true ? { generated: true } : {}),
    };
  });
}

async function constraintsOf(query: CatalogQuery, table: TableRef, types: readonly string[]): Promise<readonly (readonly CellValue[])[]> {
  return query(
    `SELECT constraint_name, constraint_type, constraint_text, constraint_column_names, referenced_table, referenced_column_names
     FROM duckdb_constraints() WHERE ${ON_TABLE} AND constraint_type IN (${types.map((t) => `'${t}'`).join(', ')})
     ORDER BY constraint_type, constraint_index`,
    [table.schema, table.name],
  );
}

/** Created indexes, after the ones DuckDB keeps for the primary key and unique constraints. */
export async function listIndexes(query: CatalogQuery, table: TableRef): Promise<IndexInfo[]> {
  const keys = await constraintsOf(query, table, ['PRIMARY KEY', 'UNIQUE']);
  const created = await query(
    `SELECT index_name, is_unique, expressions::VARCHAR[], sql FROM duckdb_indexes() WHERE ${ON_TABLE} ORDER BY is_unique DESC, index_name`,
    [table.schema, table.name],
  );
  return [
    ...keys.map(([name, type, definition, columns]) => ({
      name: text(name),
      columns: names(columns),
      unique: true,
      primary: type === 'PRIMARY KEY',
      method: INDEX_METHOD,
      definition: text(definition),
    })),
    ...created.map(([name, unique, expressions, sql]) => ({
      name: text(name),
      columns: names(expressions).map(unquote),
      unique: unique === true,
      primary: false,
      method: INDEX_METHOD,
      definition: text(sql).replace(/;\s*$/, ''),
    })),
  ];
}

export async function listForeignKeys(query: CatalogQuery, table: TableRef): Promise<ForeignKeyInfo[]> {
  const rows = await constraintsOf(query, table, ['FOREIGN KEY']);
  return rows.map(([name, , , columns, refTable, refColumns]) => ({
    name: text(name),
    columns: names(columns),
    // DuckDB has no foreign keys across schemas.
    refSchema: table.schema,
    refTable: text(refTable),
    refColumns: names(refColumns),
    onUpdate: FK_ACTION,
    onDelete: FK_ACTION,
  }));
}

export async function listConstraints(query: CatalogQuery, table: TableRef): Promise<ConstraintInfo[]> {
  const rows = await constraintsOf(query, table, ['CHECK', 'UNIQUE']);
  return rows.map(([name, type, definition]) => ({
    name: text(name),
    type: type === 'CHECK' ? 'check' : 'unique',
    definition: text(definition),
  }));
}

function typeInfo(name: string, logicalType: string, labels: CellValue | undefined): TypeInfo {
  return logicalType === 'ENUM' ? { name, kind: 'enum', details: names(labels) } : { name, kind: 'domain', details: [logicalType] };
}

/** Macros (shown as functions), sequences and user-defined types. */
export async function listSchemaObjects(query: CatalogQuery, schema: string): Promise<SchemaObjects> {
  const inSchema = `${HERE} AND schema_name = $1`;
  const macros = await query(
    `SELECT function_name, function_type, parameters FROM duckdb_functions()
     WHERE ${inSchema} AND NOT internal AND function_type IN ('macro', 'table_macro') ORDER BY function_name`,
    [schema],
  );
  const sequences = await query(`SELECT sequence_name FROM duckdb_sequences() WHERE ${inSchema} ORDER BY sequence_name`, [schema]);
  const types = await query(
    `SELECT type_name, logical_type, labels FROM duckdb_types() WHERE ${inSchema} AND NOT internal ORDER BY type_name`,
    [schema],
  );
  return {
    routines: macros.map(([name, type, parameters]) => ({
      name: text(name),
      kind: 'function',
      signature: `(${names(parameters).join(', ')})`,
      returns: type === 'table_macro' ? 'TABLE' : '',
    })),
    sequences: sequences.map(([name]) => text(name)),
    types: types.map(([name, type, labels]) => typeInfo(text(name), text(type), labels)),
  };
}
