/** SQL to rename and drop indexes, constraints, foreign keys, triggers, sequences, routines and types. Pure, unit-tested. */
import { qualifiedName, quoteIdent } from '../../sql/dialect';
import { assertNever, DIALECT_NAME, isFileDialect } from '../../shared/dialects';
import type { Dialect } from '../../shared/types';
import { identityArguments, qualify } from '../ddl/sqlText';
import type { DropOptions } from './sqlDatabase';
import { UnsupportedError } from './unsupported';

export type LeafKind = 'index' | 'constraint' | 'foreignKey' | 'trigger' | 'sequence' | 'routine' | 'type';

export interface LeafObject {
  readonly kind: LeafKind;
  readonly schema: string;
  readonly name: string;
  /** Table-level objects (index, constraint, foreign key, trigger): the table they belong to. */
  readonly table?: string;
  /** Routines: "(a integer, b text)" as listed by the catalog. */
  readonly signature?: string;
  /** Routines: function, procedure, aggregate or window. */
  readonly routineKind?: string;
  /** PostgreSQL types: domains are dropped and renamed with DOMAIN instead of TYPE. */
  readonly isDomain?: boolean;
}

export const LEAF_LABEL: Readonly<Record<LeafKind, string>> = {
  index: 'index',
  constraint: 'constraint',
  foreignKey: 'foreign key',
  trigger: 'trigger',
  sequence: 'sequence',
  routine: 'routine',
  type: 'type',
};

function tableOf(object: LeafObject): string {
  if (!object.table) {
    throw new Error(`The ${LEAF_LABEL[object.kind]} ${object.name} has no table.`);
  }
  return object.table;
}

function onTable(dialect: Dialect, object: LeafObject): string {
  return qualifiedName(dialect, { schema: object.schema, name: tableOf(object) });
}

function routineWord(object: LeafObject): string {
  if (object.routineKind === 'procedure') return 'PROCEDURE';
  if (object.routineKind === 'aggregate') return 'AGGREGATE';
  return 'FUNCTION';
}

/** schema.name(args) for PostgreSQL; the argument list comes from the catalog, never from user input. */
function pgRoutineName(object: LeafObject): string {
  const args = identityArguments(object.signature);
  return `${qualify('postgres', object.schema, object.name)}${args === undefined ? '' : `(${args})`}`;
}

function unsupported(dialect: Dialect, action: string, object: LeafObject): never {
  const hint = isFileDialect(dialect) && (object.kind === 'constraint' || object.kind === 'foreignKey') ? ` ${DIALECT_NAME[dialect]} can only change table constraints by recreating the table.` : '';
  throw new UnsupportedError(`${DIALECT_NAME[dialect]} cannot ${action} a ${LEAF_LABEL[object.kind]} directly.${hint}`);
}

/** True when buildRenameObject supports this kind in this dialect. */
export function canRenameObject(dialect: Dialect, kind: LeafKind): boolean {
  if (dialect === 'postgres') return true;
  return dialect === 'mysql' && kind === 'index';
}

export function buildRenameObject(dialect: Dialect, object: LeafObject, newName: string): string {
  if (!canRenameObject(dialect, object.kind)) {
    unsupported(dialect, 'rename', object);
  }
  const to = quoteIdent(dialect, newName);
  if (dialect === 'mysql') {
    return `ALTER TABLE ${onTable(dialect, object)} RENAME INDEX ${quoteIdent(dialect, object.name)} TO ${to}`;
  }
  const name = qualify(dialect, object.schema, object.name);
  switch (object.kind) {
    case 'index':
      return `ALTER INDEX ${name} RENAME TO ${to}`;
    case 'sequence':
      return `ALTER SEQUENCE ${name} RENAME TO ${to}`;
    case 'type':
      return `ALTER ${object.isDomain ? 'DOMAIN' : 'TYPE'} ${name} RENAME TO ${to}`;
    case 'routine':
      return `ALTER ${routineWord(object)} ${pgRoutineName(object)} RENAME TO ${to}`;
    case 'trigger':
      return `ALTER TRIGGER ${quoteIdent(dialect, object.name)} ON ${onTable(dialect, object)} RENAME TO ${to}`;
    case 'constraint':
    case 'foreignKey':
      return `ALTER TABLE ${onTable(dialect, object)} RENAME CONSTRAINT ${quoteIdent(dialect, object.name)} TO ${to}`;
  }
}

/** What DuckDB can drop by itself; functions created by the user are macros. */
const DUCKDB_DROP_WORD: Readonly<Partial<Record<LeafKind, string>>> = { index: 'INDEX', sequence: 'SEQUENCE', type: 'TYPE', routine: 'MACRO' };

/** True when buildDropObject supports this kind in this dialect. */
export function canDropObject(dialect: Dialect, kind: LeafKind): boolean {
  switch (dialect) {
    case 'postgres':
      return true;
    case 'mysql':
      return kind !== 'type';
    case 'sqlite':
      return kind === 'index' || kind === 'trigger';
    case 'duckdb':
      return kind in DUCKDB_DROP_WORD;
    default:
      return assertNever(dialect);
  }
}

function buildPgDrop(object: LeafObject, options: DropOptions): string {
  const ifExists = options.ifExists ? ' IF EXISTS' : '';
  const cascade = options.cascade ? ' CASCADE' : '';
  const name = qualify('postgres', object.schema, object.name);
  switch (object.kind) {
    case 'index':
      return `DROP INDEX${ifExists} ${name}${cascade}`;
    case 'sequence':
      return `DROP SEQUENCE${ifExists} ${name}${cascade}`;
    case 'type':
      return `DROP ${object.isDomain ? 'DOMAIN' : 'TYPE'}${ifExists} ${name}${cascade}`;
    case 'routine':
      return `DROP ${routineWord(object)}${ifExists} ${pgRoutineName(object)}${cascade}`;
    case 'trigger':
      return `DROP TRIGGER${ifExists} ${quoteIdent('postgres', object.name)} ON ${onTable('postgres', object)}${cascade}`;
    case 'constraint':
    case 'foreignKey':
      return `ALTER TABLE ${onTable('postgres', object)} DROP CONSTRAINT${ifExists} ${quoteIdent('postgres', object.name)}${cascade}`;
  }
}

function buildMysqlDrop(object: LeafObject, options: DropOptions): string {
  const ifExists = options.ifExists ? ' IF EXISTS' : '';
  const name = qualify('mysql', object.schema, object.name);
  switch (object.kind) {
    case 'index':
      return object.name === 'PRIMARY'
        ? `ALTER TABLE ${onTable('mysql', object)} DROP PRIMARY KEY`
        : `DROP INDEX ${quoteIdent('mysql', object.name)} ON ${onTable('mysql', object)}`;
    case 'constraint':
      // DROP CONSTRAINT works on MySQL 8.0.19+ and MariaDB; MySQL lists only CHECK constraints here.
      return `ALTER TABLE ${onTable('mysql', object)} DROP CONSTRAINT ${quoteIdent('mysql', object.name)}`;
    case 'foreignKey':
      return `ALTER TABLE ${onTable('mysql', object)} DROP FOREIGN KEY ${quoteIdent('mysql', object.name)}`;
    case 'trigger':
      return `DROP TRIGGER${ifExists} ${name}`;
    case 'sequence':
      return `DROP SEQUENCE${ifExists} ${name}`;
    case 'routine':
      return `DROP ${object.routineKind === 'procedure' ? 'PROCEDURE' : 'FUNCTION'}${ifExists} ${name}`;
    case 'type':
      return unsupported('mysql', 'drop', object);
  }
}

export function buildDropObject(dialect: Dialect, object: LeafObject, options: DropOptions = {}): string {
  if (!canDropObject(dialect, object.kind)) {
    unsupported(dialect, 'drop', object);
  }
  if (dialect === 'postgres') return buildPgDrop(object, options);
  if (dialect === 'mysql') return buildMysqlDrop(object, options);
  const ifExists = options.ifExists ? ' IF EXISTS' : '';
  const word = dialect === 'duckdb' ? DUCKDB_DROP_WORD[object.kind] : object.kind === 'index' ? 'INDEX' : 'TRIGGER';
  return `DROP ${word}${ifExists} ${qualify(dialect, object.schema, object.name)}`;
}

/**
 * Whether a CASCADE choice is offered when dropping this kind. On DuckDB only for schemas: there,
 * CASCADE on anything else drops whole tables that merely refer to it.
 */
export function offersCascade(dialect: Dialect, kind: LeafKind | 'column' | 'relation' | 'schema'): boolean {
  return dialect === 'duckdb' ? kind === 'schema' : dialect === 'postgres' && kind !== 'trigger';
}
