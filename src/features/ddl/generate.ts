/** Picks the right DDL reader for a target and dialect. */
import type { DatabaseAdapter } from '../../adapters/types';
import { assertNever } from '../../shared/dialects';
import { buildDuckDbEditScript, duckDbIndexDdl, duckDbMacroDdl, duckDbSequenceDdl, duckDbTableDdl, duckDbTypeDdl, duckDbViewDdl } from './duckdbDdl';
import { buildMysqlEditScript } from './mysqlBuilders';
import { mysqlConstraintDdl, mysqlForeignKeyDdl, mysqlIndexDdl, mysqlRoutineDdl, mysqlShowCreate, mysqlTableDdl } from './mysqlDdl';
import { buildPgEditScript } from './pgBuilders';
import { pgConstraintDdl, pgIndexDdl, pgRoutineDdl, pgSequenceDdl, pgTriggerDdl, pgTypeDdl } from './pgObjects';
import { pgTableDdl, pgViewDdl } from './pgTable';
import { buildSqliteViewEditScript, sqliteObjectSql, sqliteTableDdl, sqliteViewDdl } from './sqliteDdl';
import { joinStatements, qualify } from './sqlText';
import type { DdlTarget } from './target';

type ObjectTarget = Extract<DdlTarget, { kind: 'object' }>;

function unsupported(target: DdlTarget, dialect: string): Error {
  const what = target.kind === 'object' ? target.object : target.relation;
  return new Error(`Data Studio cannot generate the definition of a ${what} on ${dialect}.`);
}

async function postgresObject(adapter: DatabaseAdapter, t: ObjectTarget): Promise<string> {
  const table = t.table ?? '';
  switch (t.object) {
    case 'routine':
      return pgRoutineDdl(adapter, t.schema, t.name, t.signature);
    case 'sequence':
      return pgSequenceDdl(adapter, t.schema, t.name);
    case 'type':
      return pgTypeDdl(adapter, t.schema, t.name);
    case 'index':
      return pgIndexDdl(adapter, t.schema, t.name);
    case 'trigger':
      return pgTriggerDdl(adapter, t.schema, table, t.name);
    case 'constraint':
    case 'foreignKey':
      return pgConstraintDdl(adapter, t.schema, table, t.name);
  }
}

async function mysqlObject(adapter: DatabaseAdapter, t: ObjectTarget): Promise<string> {
  const table = t.table ?? '';
  switch (t.object) {
    case 'routine':
      return mysqlRoutineDdl(adapter, t.schema, t.name, t.routineKind);
    case 'index':
      return mysqlIndexDdl(adapter, t.schema, table, t.name);
    case 'trigger':
      return joinStatements([await mysqlShowCreate(adapter, 'TRIGGER', t.schema, t.name)]);
    case 'constraint':
      return mysqlConstraintDdl(adapter, t.schema, table, t.name);
    case 'foreignKey':
      return mysqlForeignKeyDdl(adapter, t.schema, table, t.name);
    default:
      throw unsupported(t, 'MySQL');
  }
}

async function sqliteObject(adapter: DatabaseAdapter, t: ObjectTarget): Promise<string> {
  switch (t.object) {
    case 'index':
    case 'trigger':
      return joinStatements([await sqliteObjectSql(adapter, t.object, t.name)]);
    case 'constraint':
    case 'foreignKey':
      // SQLite constraints only exist inside CREATE TABLE.
      return sqliteTableDdl(adapter, t.table ?? '');
    default:
      throw unsupported(t, 'SQLite');
  }
}

async function duckDbObject(adapter: DatabaseAdapter, t: ObjectTarget): Promise<string> {
  switch (t.object) {
    case 'index':
      return duckDbIndexDdl(adapter, t.schema, t.name);
    case 'sequence':
      return duckDbSequenceDdl(adapter, t.schema, t.name);
    case 'routine':
      return duckDbMacroDdl(adapter, t.schema, t.name);
    case 'type':
      return duckDbTypeDdl(adapter, t.schema, t.name);
    case 'constraint':
    case 'foreignKey':
      // Like SQLite, DuckDB has constraints only inside CREATE TABLE.
      return duckDbTableDdl(adapter, { schema: t.schema, name: t.table ?? '' });
    default:
      throw unsupported(t, 'DuckDB');
  }
}

async function relationDdl(adapter: DatabaseAdapter, t: Extract<DdlTarget, { kind: 'relation' }>): Promise<string> {
  const isView = t.relation === 'view' || t.relation === 'materializedView';
  switch (adapter.dialect) {
    case 'postgres':
      return isView ? pgViewDdl(adapter, t.schema, t.name) : pgTableDdl(adapter, t.schema, t.name);
    case 'mysql':
      return mysqlTableDdl(adapter, t.schema, t.name, isView);
    case 'sqlite':
      return isView ? sqliteViewDdl(adapter, t.name) : sqliteTableDdl(adapter, t.name);
    case 'duckdb':
      return isView ? duckDbViewDdl(adapter, t.schema, t.name) : duckDbTableDdl(adapter, t);
    default:
      return assertNever(adapter.dialect);
  }
}

/** The CREATE statement(s) that recreate the target. */
export async function generateDdl(adapter: DatabaseAdapter, target: DdlTarget): Promise<string> {
  if (target.kind === 'relation') {
    return relationDdl(adapter, target);
  }
  switch (adapter.dialect) {
    case 'postgres':
      return postgresObject(adapter, target);
    case 'mysql':
      return mysqlObject(adapter, target);
    case 'sqlite':
      return sqliteObject(adapter, target);
    case 'duckdb':
      return duckDbObject(adapter, target);
    default:
      return assertNever(adapter.dialect);
  }
}

/** Whether "Edit Definition" applies: views and routines only. */
export function isEditable(target: DdlTarget): boolean {
  return target.kind === 'relation' ? target.relation === 'view' || target.relation === 'materializedView' : target.object === 'routine';
}

/** A script that replaces the view or routine with whatever the user edits it to. */
export async function generateEditScript(adapter: DatabaseAdapter, target: DdlTarget): Promise<string> {
  if (!isEditable(target)) {
    throw new Error('Edit Definition works on views, functions and procedures. Use Show CREATE Statement for other objects.');
  }
  const name = qualify(adapter.dialect, target.schema, target.name);
  const isRoutine = target.kind === 'object';
  const materialized = target.kind === 'relation' && target.relation === 'materializedView';
  switch (adapter.dialect) {
    case 'postgres':
      return buildPgEditScript(isRoutine ? 'routine' : materialized ? 'materializedView' : 'view', await generateDdl(adapter, target), name);
    case 'mysql': {
      const kind = !isRoutine ? 'view' : target.routineKind === 'procedure' ? 'procedure' : 'function';
      const create = await mysqlShowCreate(adapter, kind === 'view' ? 'VIEW' : kind === 'function' ? 'FUNCTION' : 'PROCEDURE', target.schema, target.name);
      return buildMysqlEditScript(kind, target.schema, target.name, create);
    }
    case 'sqlite':
      if (isRoutine) throw unsupported(target, 'SQLite');
      return buildSqliteViewEditScript(target.name, await sqliteObjectSql(adapter, 'view', target.name));
    case 'duckdb':
      return buildDuckDbEditScript(isRoutine ? 'macro' : 'view', target.name, await generateDdl(adapter, target));
    default:
      return assertNever(adapter.dialect);
  }
}
