/** DuckDB keeps a CREATE statement for most objects; macros and types are put together from the catalog. */
import type { DatabaseAdapter } from '../../adapters/types';
import type { CellValue, TableRef } from '../../shared/types';
import { catalogRows, field, text } from './rows';
import { commentBlock, joinStatements, qualify, sqlLiteral, terminate } from './sqlText';

const HERE = 'database_name = current_database() AND schema_name = $1';

type Stored = 'table' | 'view' | 'index' | 'sequence';

async function storedRow(adapter: DatabaseAdapter, kind: Stored, schema: string, name: string): Promise<Readonly<Record<string, CellValue>>> {
  const [row] = await catalogRows(
    adapter,
    `SELECT sql, comment FROM duckdb_${kind === 'index' ? 'indexes' : `${kind}s`}() WHERE ${HERE} AND ${kind}_name = $2`,
    [schema, name],
  );
  if (!row) {
    throw new Error(
      kind === 'index'
        ? `${name} belongs to a key or unique constraint; see its table's CREATE statement.`
        : `${name} no longer exists. Refresh the Connections view.`,
    );
  }
  return row as Readonly<Record<string, CellValue>>;
}

function commentOn(kind: string, target: string, comment: unknown): string[] {
  return typeof comment === 'string' && comment !== '' ? [`COMMENT ON ${kind} ${target} IS ${sqlLiteral('duckdb', comment)}`] : [];
}

/** CREATE TABLE (constraints are inline), then its indexes and comments. */
export async function duckDbTableDdl(adapter: DatabaseAdapter, table: TableRef): Promise<string> {
  const params = [table.schema, table.name];
  const row = await storedRow(adapter, 'table', table.schema, table.name);
  const indexes = await catalogRows(adapter, `SELECT sql FROM duckdb_indexes() WHERE ${HERE} AND table_name = $2 ORDER BY index_name`, params);
  const comments = await catalogRows(
    adapter,
    `SELECT column_name, comment FROM duckdb_columns() WHERE ${HERE} AND table_name = $2 AND comment IS NOT NULL ORDER BY column_index`,
    params,
  );
  const name = qualify('duckdb', table.schema, table.name);
  return joinStatements([
    text(field(row, 'sql')),
    ...indexes.map((r) => text(field(r, 'sql'))),
    ...commentOn('TABLE', name, row.comment),
    ...comments.flatMap((r) => commentOn('COLUMN', `${name}."${text(field(r, 'column_name')).replaceAll('"', '""')}"`, field(r, 'comment'))),
  ]);
}

export async function duckDbViewDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  return joinStatements([text(field(await storedRow(adapter, 'view', schema, name), 'sql'))]);
}

export async function duckDbIndexDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  return joinStatements([text(field(await storedRow(adapter, 'index', schema, name), 'sql'))]);
}

/** The stored statement leaves the schema out, so it is put back. */
export async function duckDbSequenceDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const sql = text(field(await storedRow(adapter, 'sequence', schema, name), 'sql'));
  return joinStatements([sql.replace(/^\s*CREATE\s+SEQUENCE\s+(?:"(?:[^"]|"")*"|[^\s"]+)/i, () => `CREATE SEQUENCE ${qualify('duckdb', schema, name)}`)]);
}

export async function duckDbTypeDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT logical_type, labels FROM duckdb_types() WHERE ${HERE} AND type_name = $2 AND NOT internal`,
    [schema, name],
  );
  if (!row) throw new Error(`${name} no longer exists. Refresh the Connections view.`);
  const labels: unknown = JSON.parse(text(field(row, 'labels') ?? '[]'));
  if (text(field(row, 'logical_type')) !== 'ENUM' || !Array.isArray(labels)) {
    throw new Error(`DuckDB does not keep the full definition of ${name}, only that it is a ${text(field(row, 'logical_type'))}.`);
  }
  return joinStatements([`CREATE TYPE ${qualify('duckdb', schema, name)} AS ENUM (${labels.map((l) => sqlLiteral('duckdb', String(l))).join(', ')})`]);
}

const MACRO_NOTE = 'DuckDB does not report default values of macro parameters, so add them back if the macro had any.';

/** CREATE OR REPLACE MACRO with every overload. */
export async function duckDbMacroDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const rows = await catalogRows(
    adapter,
    `SELECT function_type, parameters, macro_definition FROM duckdb_functions()
     WHERE ${HERE} AND function_name = $2 AND function_type IN ('macro', 'table_macro')`,
    [schema, name],
  );
  if (rows.length === 0) throw new Error(`${name} no longer exists. Refresh the Connections view.`);
  const overloads = rows.map((r) => {
    const parameters = JSON.parse(text(field(r, 'parameters') ?? '[]')) as string[];
    const table = text(field(r, 'function_type')) === 'table_macro' ? 'TABLE ' : '';
    return `(${parameters.join(', ')}) AS ${table}${text(field(r, 'macro_definition'))}`;
  });
  return `${commentBlock([MACRO_NOTE])}\n${terminate(`CREATE OR REPLACE MACRO ${qualify('duckdb', schema, name)}${overloads.join(',\n  ')}`)}\n`;
}

/** The view or macro as CREATE OR REPLACE, ready to change and run. */
export function buildDuckDbEditScript(what: 'view' | 'macro', name: string, create: string): string {
  const replace = create.replace(/^\s*CREATE\s+VIEW\b/i, 'CREATE OR REPLACE VIEW');
  return `${commentBlock([`Edit the ${what} ${name}, then run this script.`])}\n\n${replace}`;
}
