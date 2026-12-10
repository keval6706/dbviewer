/** MySQL/MariaDB definitions via SHOW CREATE and information_schema. */
import type { DatabaseAdapter } from '../../adapters/types';
import { buildMysqlCheck, buildMysqlForeignKey, buildMysqlIndex, type MysqlIndexPart } from './mysqlBuilders';
import { catalogRows, field, text, textOrNull, type Row } from './rows';
import { joinStatements, qualify } from './sqlText';

type ShowKind = 'TABLE' | 'VIEW' | 'FUNCTION' | 'PROCEDURE' | 'TRIGGER';

const SHOW_COLUMN: Readonly<Record<ShowKind, string>> = {
  TABLE: 'Create Table',
  VIEW: 'Create View',
  FUNCTION: 'Create Function',
  PROCEDURE: 'Create Procedure',
  TRIGGER: 'SQL Original Statement',
};

/** Runs SHOW CREATE … and returns the statement text. Identifiers are quoted, never interpolated raw. */
export async function mysqlShowCreate(adapter: DatabaseAdapter, kind: ShowKind, schema: string, name: string): Promise<string> {
  const rows = await catalogRows(adapter, `SHOW CREATE ${kind} ${qualify('mysql', schema, name)}`);
  // SHOW CREATE TABLE on a view answers with the view's definition instead.
  const value = rows[0] ? (field(rows[0], SHOW_COLUMN[kind]) ?? field(rows[0], 'Create View')) : null;
  if (value === null) {
    const hint = kind === 'FUNCTION' || kind === 'PROCEDURE' ? ' You need to be its definer or have the SHOW_ROUTINE privilege to see it.' : '';
    throw new Error(`MySQL did not return the definition of ${schema}.${name}.${hint}`);
  }
  return text(value);
}

/** SHOW CREATE TABLE has indexes and foreign keys but not triggers, so they are appended. */
export async function mysqlTableDdl(adapter: DatabaseAdapter, schema: string, name: string, isView: boolean): Promise<string> {
  const create = await mysqlShowCreate(adapter, isView ? 'VIEW' : 'TABLE', schema, name);
  if (isView) {
    return joinStatements([create]);
  }
  const triggers = await catalogRows(
    adapter,
    `SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS
     WHERE EVENT_OBJECT_SCHEMA = ? AND EVENT_OBJECT_TABLE = ? ORDER BY ACTION_TIMING, EVENT_MANIPULATION, ACTION_ORDER`,
    [schema, name],
  );
  const triggerSql: string[] = [];
  for (const trigger of triggers) {
    triggerSql.push(await mysqlShowCreate(adapter, 'TRIGGER', schema, text(field(trigger, 'name'))));
  }
  return joinStatements([create, ...triggerSql]);
}

export async function mysqlRoutineDdl(adapter: DatabaseAdapter, schema: string, name: string, routineKind: string | undefined): Promise<string> {
  return joinStatements([await mysqlShowCreate(adapter, routineKind === 'procedure' ? 'PROCEDURE' : 'FUNCTION', schema, name)]);
}

function toPart(row: Row): MysqlIndexPart {
  const subPart = field(row, 'SUB_PART');
  return {
    column: textOrNull(field(row, 'COLUMN_NAME')),
    // EXPRESSION exists from MySQL 8.0.13; SELECT * keeps older servers and MariaDB working.
    expression: textOrNull(field(row, 'EXPRESSION')),
    subPart: subPart === null ? null : Number(subPart),
    descending: text(field(row, 'COLLATION')) === 'D',
  };
}

export async function mysqlIndexDdl(adapter: DatabaseAdapter, schema: string, table: string, name: string): Promise<string> {
  const rows = await catalogRows(
    adapter,
    `SELECT * FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? ORDER BY SEQ_IN_INDEX`,
    [schema, table, name],
  );
  if (rows.length === 0) {
    throw new Error(`Index ${name} on ${schema}.${table} no longer exists. Refresh the Connections view.`);
  }
  return buildMysqlIndex({
    schema,
    table,
    name,
    unique: Number(field(rows[0], 'NON_UNIQUE')) === 0,
    type: text(field(rows[0], 'INDEX_TYPE')),
    parts: rows.map(toPart),
  });
}

export async function mysqlForeignKeyDdl(adapter: DatabaseAdapter, schema: string, table: string, name: string): Promise<string> {
  const fk = (await adapter.listForeignKeys({ schema, name: table })).find((f) => f.name === name);
  if (!fk) {
    throw new Error(`Foreign key ${name} on ${schema}.${table} no longer exists. Refresh the Connections view.`);
  }
  return buildMysqlForeignKey({ schema, table, ...fk, name });
}

export async function mysqlConstraintDdl(adapter: DatabaseAdapter, schema: string, table: string, name: string): Promise<string> {
  const check = (await adapter.listConstraints({ schema, name: table })).find((c) => c.name === name);
  if (check) {
    return buildMysqlCheck(schema, table, name, check.definition);
  }
  // Unique constraints are indexes in MySQL.
  return mysqlIndexDdl(adapter, schema, table, name);
}
