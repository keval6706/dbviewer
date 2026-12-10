/** Reads PostgreSQL tables and views from the catalog and renders their DDL. */
import type { DatabaseAdapter } from '../../adapters/types';
import { buildPgCreateTable, buildPgCreateView, type PgColumnSpec, type PgConstraintSpec, type PgTableSpec } from './pgBuilders';
import { catalogRows, field, flag, text, textOrNull, type Row } from './rows';

interface Relation {
  readonly oid: string;
  readonly relkind: string;
  readonly unlogged: boolean;
  readonly comment: string | null;
  readonly partitionKey: string | null;
  readonly partitionOf: { readonly parent: string; readonly bound: string } | null;
  readonly options: string;
}

export async function findRelation(adapter: DatabaseAdapter, schema: string, name: string): Promise<Relation> {
  const [row] = await catalogRows(
    adapter,
    `SELECT c.oid::text AS oid, c.relkind::text AS relkind, c.relpersistence = 'u' AS unlogged,
            obj_description(c.oid, 'pg_class') AS comment,
            CASE WHEN c.relkind = 'p' THEN pg_get_partkeydef(c.oid) END AS partkey,
            CASE WHEN c.relispartition THEN (SELECT i.inhparent::regclass::text FROM pg_inherits i WHERE i.inhrelid = c.oid LIMIT 1) END AS parent,
            CASE WHEN c.relispartition THEN pg_get_expr(c.relpartbound, c.oid) END AS bound,
            COALESCE(array_to_string(c.reloptions, ', '), '') AS options
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = $2`,
    [schema, name],
  );
  if (!row) {
    throw new Error(`${schema}.${name} no longer exists. Refresh the Connections view.`);
  }
  const parent = textOrNull(field(row, 'parent'));
  return {
    oid: text(field(row, 'oid')),
    relkind: text(field(row, 'relkind')),
    unlogged: flag(field(row, 'unlogged')),
    comment: textOrNull(field(row, 'comment')),
    partitionKey: textOrNull(field(row, 'partkey')),
    partitionOf: parent ? { parent, bound: text(field(row, 'bound')) } : null,
    options: text(field(row, 'options')),
  };
}

async function serverVersion(adapter: DatabaseAdapter): Promise<number> {
  const [row] = await catalogRows(adapter, `SELECT current_setting('server_version_num')::int AS v`);
  return Number(row ? field(row, 'v') : 0);
}

function toColumn(row: Row): PgColumnSpec {
  const identity = text(field(row, 'identity'));
  const defaultExpr = textOrNull(field(row, 'default_expr'));
  return {
    name: text(field(row, 'name')),
    type: text(field(row, 'type')),
    notNull: flag(field(row, 'not_null')),
    defaultExpr,
    identity: identity === 'a' || identity === 'd' ? identity : '',
    generatedExpr: text(field(row, 'generated')) === 's' ? defaultExpr : null,
    collation: textOrNull(field(row, 'collation')),
    serial: field(row, 'serial_seq') !== null && (defaultExpr ?? '').startsWith('nextval('),
    comment: textOrNull(field(row, 'comment')),
  };
}

export async function readColumns(adapter: DatabaseAdapter, oid: string): Promise<PgColumnSpec[]> {
  // attgenerated exists from PostgreSQL 12.
  const generated = (await serverVersion(adapter)) >= 120000 ? 'a.attgenerated::text' : "''";
  const rows = await catalogRows(
    adapter,
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
            pg_get_expr(d.adbin, d.adrelid) AS default_expr, a.attidentity::text AS identity, ${generated} AS generated,
            CASE WHEN a.attcollation <> 0 AND a.attcollation <> t.typcollation THEN quote_ident(co.collname) END AS collation,
            pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) AS serial_seq,
            col_description(c.oid, a.attnum) AS comment
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_type t ON t.oid = a.atttypid
     LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     LEFT JOIN pg_collation co ON co.oid = a.attcollation
     WHERE a.attrelid = $1::oid AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [oid],
  );
  return rows.map(toColumn);
}

async function readConstraints(adapter: DatabaseAdapter, oid: string): Promise<PgConstraintSpec[]> {
  // Constraints inherited from a parent (partitions) are created by the parent, so only local ones are listed.
  const rows = await catalogRows(
    adapter,
    `SELECT conname AS name, contype::text AS type, pg_get_constraintdef(oid, true) AS definition
     FROM pg_constraint WHERE conrelid = $1::oid AND contype IN ('p', 'u', 'c', 'x', 'f') AND conislocal
     ORDER BY conname`,
    [oid],
  );
  return rows.map((r) => ({
    name: text(field(r, 'name')),
    type: text(field(r, 'type')) as PgConstraintSpec['type'],
    definition: text(field(r, 'definition')),
  }));
}

/** CREATE INDEX statements for indexes that no constraint created. */
export async function readIndexes(adapter: DatabaseAdapter, oid: string): Promise<string[]> {
  const rows = await catalogRows(
    adapter,
    `SELECT pg_get_indexdef(i.indexrelid) AS definition
     FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = $1::oid
       AND NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = i.indexrelid AND con.conrelid = i.indrelid)
     ORDER BY ic.relname`,
    [oid],
  );
  return rows.map((r) => text(field(r, 'definition')));
}

async function readTriggers(adapter: DatabaseAdapter, oid: string): Promise<string[]> {
  const rows = await catalogRows(
    adapter,
    `SELECT pg_get_triggerdef(oid, true) AS definition FROM pg_trigger
     WHERE tgrelid = $1::oid AND NOT tgisinternal ORDER BY tgname`,
    [oid],
  );
  return rows.map((r) => text(field(r, 'definition')));
}

async function readForeign(adapter: DatabaseAdapter, oid: string): Promise<PgTableSpec['foreign']> {
  const [row] = await catalogRows(
    adapter,
    `SELECT s.srvname AS server,
            COALESCE((SELECT string_agg(quote_ident(o.option_name) || ' ' || quote_literal(o.option_value), ', ')
                      FROM pg_options_to_table(ft.ftoptions) o), '') AS options
     FROM pg_foreign_table ft JOIN pg_foreign_server s ON s.oid = ft.ftserver WHERE ft.ftrelid = $1::oid`,
    [oid],
  );
  return row ? { server: text(field(row, 'server')), options: text(field(row, 'options')) } : null;
}

/** Everything needed to recreate a table; exported so tests can render it under another name. */
export async function readPgTableSpec(adapter: DatabaseAdapter, schema: string, name: string): Promise<PgTableSpec> {
  const relation = await findRelation(adapter, schema, name);
  if (!['r', 'p', 'f'].includes(relation.relkind)) {
    throw new Error(`${schema}.${name} is not a table.`);
  }
  const foreign = relation.relkind === 'f' ? await readForeign(adapter, relation.oid) : null;
  return {
    schema,
    name,
    unlogged: relation.unlogged,
    columns: await readColumns(adapter, relation.oid),
    constraints: await readConstraints(adapter, relation.oid),
    partitionKey: relation.partitionKey,
    partitionOf: relation.partitionOf,
    foreign,
    indexes: foreign ? [] : await readIndexes(adapter, relation.oid),
    triggers: await readTriggers(adapter, relation.oid),
    comment: relation.comment,
  };
}

export async function pgTableDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  return buildPgCreateTable(await readPgTableSpec(adapter, schema, name));
}

export async function pgViewDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const relation = await findRelation(adapter, schema, name);
  if (relation.relkind !== 'v' && relation.relkind !== 'm') {
    throw new Error(`${schema}.${name} is not a view.`);
  }
  const [row] = await catalogRows(adapter, `SELECT pg_get_viewdef($1::oid, true) AS query`, [relation.oid]);
  const materialized = relation.relkind === 'm';
  return buildPgCreateView({
    schema,
    name,
    query: text(row ? field(row, 'query') : null),
    materialized,
    // check_option is written as WITH (check_option=…) which PostgreSQL accepts in CREATE VIEW.
    options: relation.options,
    indexes: materialized ? await readIndexes(adapter, relation.oid) : [],
    comment: relation.comment,
  });
}
