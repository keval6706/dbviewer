/**
 * PostgreSQL DDL text built from catalog facts. Pure, unit-tested; src/features/ddl/pgCatalog.ts
 * reads the facts. Expressions (defaults, constraint and index definitions) come from the server's
 * own pg_get_* functions, so they are already valid SQL.
 */
import { quoteIdent } from '../../sql/dialect';
import { joinStatements, qualify, sqlLiteral, terminate } from './sqlText';

export interface PgColumnSpec {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
  readonly defaultExpr: string | null;
  /** 'a' GENERATED ALWAYS AS IDENTITY, 'd' BY DEFAULT, '' none. */
  readonly identity: '' | 'a' | 'd';
  /** Expression of a GENERATED ALWAYS AS (…) STORED column. */
  readonly generatedExpr: string | null;
  /** Quoted collation name when it differs from the type's default. */
  readonly collation: string | null;
  /** The default is nextval() of a sequence owned by this column, i.e. it was declared serial. */
  readonly serial: boolean;
  readonly comment: string | null;
}

export interface PgConstraintSpec {
  readonly name: string;
  /** p primary, u unique, c check, x exclude, f foreign key. */
  readonly type: 'p' | 'u' | 'c' | 'x' | 'f';
  readonly definition: string;
}

export interface PgTableSpec {
  readonly schema: string;
  readonly name: string;
  readonly unlogged: boolean;
  readonly columns: readonly PgColumnSpec[];
  readonly constraints: readonly PgConstraintSpec[];
  /** e.g. "RANGE (created_at)" for a partitioned table. */
  readonly partitionKey: string | null;
  /** For a partition: the parent (quoted, qualified) and its bound, e.g. "FOR VALUES FROM (…) TO (…)". */
  readonly partitionOf: { readonly parent: string; readonly bound: string } | null;
  /** For a foreign table: server name and rendered OPTIONS list. */
  readonly foreign: { readonly server: string; readonly options: string } | null;
  /** Full CREATE INDEX statements of indexes not created by a constraint. */
  readonly indexes: readonly string[];
  readonly triggers: readonly string[];
  readonly comment: string | null;
}

const SERIAL_TYPES: Readonly<Record<string, string>> = { integer: 'serial', bigint: 'bigserial', smallint: 'smallserial' };
const CONSTRAINT_ORDER: Readonly<Record<PgConstraintSpec['type'], number>> = { p: 0, u: 1, c: 2, x: 3, f: 4 };

export function renderPgColumn(column: PgColumnSpec): string {
  const serialType = column.serial && column.identity === '' ? SERIAL_TYPES[column.type] : undefined;
  const parts = [quoteIdent('postgres', column.name), serialType ?? column.type];
  if (column.collation) parts.push(`COLLATE ${column.collation}`);
  if (column.generatedExpr) {
    parts.push(`GENERATED ALWAYS AS (${column.generatedExpr}) STORED`);
  } else if (column.identity) {
    parts.push(`GENERATED ${column.identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY`);
  } else if (column.defaultExpr !== null && !serialType) {
    parts.push(`DEFAULT ${column.defaultExpr}`);
  }
  // serial, identity and primary-key columns are NOT NULL anyway; repeating it is harmless and explicit.
  if (column.notNull && !serialType) parts.push('NOT NULL');
  return parts.join(' ');
}

function tableBody(spec: PgTableSpec): string[] {
  const columns = spec.foreign || !spec.partitionOf ? spec.columns.map(renderPgColumn) : [];
  const constraints = [...spec.constraints]
    .sort((a, b) => CONSTRAINT_ORDER[a.type] - CONSTRAINT_ORDER[b.type] || a.name.localeCompare(b.name))
    .map((c) => `CONSTRAINT ${quoteIdent('postgres', c.name)} ${c.definition}`);
  return [...columns, ...(spec.foreign ? [] : constraints)];
}

function createTableHead(spec: PgTableSpec, table: string): string {
  if (spec.foreign) return `CREATE FOREIGN TABLE ${table}`;
  return `CREATE ${spec.unlogged ? 'UNLOGGED ' : ''}TABLE ${table}`;
}

function comments(spec: PgTableSpec, table: string): string[] {
  const own = spec.comment !== null ? [`COMMENT ON TABLE ${table} IS ${sqlLiteral('postgres', spec.comment)}`] : [];
  const columns = spec.columns
    .filter((c) => c.comment !== null)
    .map((c) => `COMMENT ON COLUMN ${table}.${quoteIdent('postgres', c.name)} IS ${sqlLiteral('postgres', c.comment ?? '')}`);
  return [...own, ...columns];
}

/** CREATE TABLE with columns and constraints, then indexes, triggers and comments. */
export function buildPgCreateTable(spec: PgTableSpec): string {
  const table = qualify('postgres', spec.schema, spec.name);
  const body = tableBody(spec);
  let create = createTableHead(spec, table);
  if (spec.partitionOf && !spec.foreign) {
    create += ` PARTITION OF ${spec.partitionOf.parent}`;
    create += body.length ? ` (\n  ${body.join(',\n  ')}\n)` : '';
    create += ` ${spec.partitionOf.bound}`;
  } else {
    create += ` (\n  ${body.join(',\n  ')}\n)`;
  }
  if (spec.partitionKey) create += ` PARTITION BY ${spec.partitionKey}`;
  if (spec.foreign) create += ` SERVER ${quoteIdent('postgres', spec.foreign.server)}${spec.foreign.options ? ` OPTIONS (${spec.foreign.options})` : ''}`;
  // Foreign tables take only NOT NULL/CHECK inline; their constraints are added separately.
  const foreignConstraints = spec.foreign
    ? spec.constraints.map((c) => `ALTER FOREIGN TABLE ${table} ADD CONSTRAINT ${quoteIdent('postgres', c.name)} ${c.definition}`)
    : [];
  return joinStatements([create, ...foreignConstraints, ...spec.indexes, ...spec.triggers, ...comments(spec, table)]);
}

export interface PgViewSpec {
  readonly schema: string;
  readonly name: string;
  /** SELECT text from pg_get_viewdef. */
  readonly query: string;
  readonly materialized: boolean;
  /** reloptions such as "check_option=local, security_barrier=true", or empty. */
  readonly options: string;
  readonly indexes: readonly string[];
  readonly comment: string | null;
}

export function buildPgCreateView(spec: PgViewSpec): string {
  const name = qualify('postgres', spec.schema, spec.name);
  const head = spec.materialized ? `CREATE MATERIALIZED VIEW ${name}` : `CREATE OR REPLACE VIEW ${name}`;
  const options = spec.options ? ` WITH (${spec.options})` : '';
  const query = spec.query.trim().replace(/;+\s*$/, '');
  const create = `${head}${options} AS\n${query}${spec.materialized ? '\nWITH DATA' : ''}`;
  const comment =
    spec.comment !== null
      ? [`COMMENT ON ${spec.materialized ? 'MATERIALIZED VIEW' : 'VIEW'} ${name} IS ${sqlLiteral('postgres', spec.comment)}`]
      : [];
  return joinStatements([create, ...spec.indexes, ...comment]);
}

export interface PgSequenceSpec {
  readonly schema: string;
  readonly name: string;
  readonly dataType: string;
  readonly start: string;
  readonly min: string;
  readonly max: string;
  readonly increment: string;
  readonly cache: string;
  readonly cycle: boolean;
  /** Qualified table and column that own the sequence (serial columns), if any. */
  readonly ownedBy: string | null;
}

export function buildPgCreateSequence(spec: PgSequenceSpec): string {
  const name = qualify('postgres', spec.schema, spec.name);
  const create = [
    `CREATE SEQUENCE ${name}`,
    `  AS ${spec.dataType}`,
    `  INCREMENT BY ${spec.increment}`,
    `  MINVALUE ${spec.min}`,
    `  MAXVALUE ${spec.max}`,
    `  START WITH ${spec.start}`,
    `  CACHE ${spec.cache}`,
    `  ${spec.cycle ? 'CYCLE' : 'NO CYCLE'}`,
  ].join('\n');
  const owned = spec.ownedBy ? [`ALTER SEQUENCE ${name} OWNED BY ${spec.ownedBy}`] : [];
  return joinStatements([create, ...owned]);
}

export function buildPgCreateEnum(schema: string, name: string, labels: readonly string[]): string {
  const values = labels.map((l) => sqlLiteral('postgres', l)).join(', ');
  return joinStatements([`CREATE TYPE ${qualify('postgres', schema, name)} AS ENUM (${values})`]);
}

export interface PgDomainSpec {
  readonly schema: string;
  readonly name: string;
  readonly baseType: string;
  readonly collation: string | null;
  readonly defaultExpr: string | null;
  readonly notNull: boolean;
  readonly checks: readonly { readonly name: string; readonly definition: string }[];
}

export function buildPgCreateDomain(spec: PgDomainSpec): string {
  const parts = [`CREATE DOMAIN ${qualify('postgres', spec.schema, spec.name)} AS ${spec.baseType}`];
  if (spec.collation) parts.push(`COLLATE ${spec.collation}`);
  if (spec.defaultExpr !== null) parts.push(`DEFAULT ${spec.defaultExpr}`);
  if (spec.notNull) parts.push('NOT NULL');
  for (const check of spec.checks) parts.push(`CONSTRAINT ${quoteIdent('postgres', check.name)} ${check.definition}`);
  return joinStatements([parts.join('\n  ')]);
}

export function buildPgCreateComposite(schema: string, name: string, attributes: readonly { readonly name: string; readonly type: string }[]): string {
  const body = attributes.map((a) => `${quoteIdent('postgres', a.name)} ${a.type}`).join(',\n  ');
  return joinStatements([`CREATE TYPE ${qualify('postgres', schema, name)} AS (\n  ${body}\n)`]);
}

export function buildPgCreateRange(schema: string, name: string, subtype: string, subtypeDiff: string | null): string {
  const diff = subtypeDiff ? `,\n  SUBTYPE_DIFF = ${subtypeDiff}` : '';
  return joinStatements([`CREATE TYPE ${qualify('postgres', schema, name)} AS RANGE (\n  SUBTYPE = ${subtype}${diff}\n)`]);
}

export interface PgAggregateSpec {
  readonly schema: string;
  readonly name: string;
  readonly args: string;
  readonly transition: string;
  readonly stateType: string;
  readonly final: string | null;
  readonly initial: string | null;
}

export function buildPgCreateAggregate(spec: PgAggregateSpec): string {
  const lines = [`SFUNC = ${spec.transition}`, `STYPE = ${spec.stateType}`];
  if (spec.final) lines.push(`FINALFUNC = ${spec.final}`);
  if (spec.initial !== null) lines.push(`INITCOND = ${sqlLiteral('postgres', spec.initial)}`);
  return joinStatements([`CREATE OR REPLACE AGGREGATE ${qualify('postgres', spec.schema, spec.name)}(${spec.args}) (\n  ${lines.join(',\n  ')}\n)`]);
}

/** ALTER TABLE … ADD CONSTRAINT for one constraint shown on its own. */
export function buildPgAddConstraint(schema: string, table: string, name: string, definition: string): string {
  return joinStatements([`ALTER TABLE ${qualify('postgres', schema, table)} ADD CONSTRAINT ${quoteIdent('postgres', name)} ${definition}`]);
}

/** Header and body for "Edit Definition" of a view or routine. */
export function buildPgEditScript(kind: 'view' | 'materializedView' | 'routine', ddl: string, name: string): string {
  const header: Record<typeof kind, string[]> = {
    view: [
      `Edit the view ${name}, then run this script.`,
      'CREATE OR REPLACE VIEW can add columns at the end, but cannot drop, rename or retype existing ones;',
      'for that, run DROP VIEW first (views that depend on it must be dropped too).',
    ],
    materializedView: [
      `Edit the materialized view ${name}, then run this script.`,
      'Materialized views cannot be replaced in place, so it is dropped and created again (with its data and indexes).',
    ],
    routine: [
      `Edit ${name}, then run this script.`,
      'CREATE OR REPLACE cannot change the argument types or the return type; to change those, DROP it first.',
    ],
  };
  const body = kind === 'materializedView' ? `${terminate(`DROP MATERIALIZED VIEW ${name}`)}\n\n${ddl}` : ddl;
  return `${header[kind].map((l) => `-- ${l}`).join('\n')}\n\n${body}`;
}
