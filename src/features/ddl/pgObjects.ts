/** PostgreSQL routines, sequences, types and table-level objects, rendered as DDL. */
import type { DatabaseAdapter } from '../../adapters/types';
import {
  buildPgAddConstraint,
  buildPgCreateAggregate,
  buildPgCreateComposite,
  buildPgCreateDomain,
  buildPgCreateEnum,
  buildPgCreateRange,
  buildPgCreateSequence,
} from './pgBuilders';
import { catalogRows, field, flag, text, textOrNull } from './rows';
import { identityArguments, joinStatements, terminate } from './sqlText';

/** The oid of one overload, identified by schema, name and identity arguments. */
async function findRoutine(adapter: DatabaseAdapter, schema: string, name: string, signature: string | undefined): Promise<{ oid: string; kind: string; args: string }> {
  const rows = await catalogRows(
    adapter,
    `SELECT p.oid::text AS oid, p.prokind::text AS kind, pg_get_function_identity_arguments(p.oid) AS args
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = $1 AND p.proname = $2 ORDER BY args`,
    [schema, name],
  );
  const args = identityArguments(signature);
  const matches = args === undefined ? rows : rows.filter((r) => text(field(r, 'args')) === args);
  if (matches.length === 0) {
    throw new Error(`${schema}.${name}${signature ?? ''} no longer exists. Refresh the Connections view.`);
  }
  if (matches.length > 1) {
    throw new Error(`${schema}.${name} has ${matches.length} overloads; run the command on one of them in the Connections view.`);
  }
  const [row] = matches;
  return { oid: text(field(row, 'oid')), kind: text(field(row, 'kind')), args: text(field(row, 'args')) };
}

async function aggregateDdl(adapter: DatabaseAdapter, schema: string, name: string, oid: string, args: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT a.aggkind::text AS aggkind, a.aggtransfn::regproc::text AS transition, format_type(a.aggtranstype, NULL) AS state_type,
            CASE WHEN a.aggfinalfn::oid <> 0 THEN a.aggfinalfn::regproc::text END AS final, a.agginitval AS initial
     FROM pg_aggregate a WHERE a.aggfnoid = $1::oid`,
    [oid],
  );
  if (!row || text(field(row, 'aggkind')) !== 'n') {
    throw new Error(`${schema}.${name} is an ordered-set or hypothetical-set aggregate; Data Studio cannot generate its definition.`);
  }
  return buildPgCreateAggregate({
    schema,
    name,
    args,
    transition: text(field(row, 'transition')),
    stateType: text(field(row, 'state_type')),
    final: textOrNull(field(row, 'final')),
    initial: textOrNull(field(row, 'initial')),
  });
}

/** CREATE OR REPLACE FUNCTION/PROCEDURE (or AGGREGATE) for one overload. */
export async function pgRoutineDdl(adapter: DatabaseAdapter, schema: string, name: string, signature: string | undefined): Promise<string> {
  const routine = await findRoutine(adapter, schema, name, signature);
  if (routine.kind === 'a') {
    return aggregateDdl(adapter, schema, name, routine.oid, routine.args);
  }
  const [row] = await catalogRows(adapter, `SELECT pg_get_functiondef($1::oid) AS definition`, [routine.oid]);
  return `${terminate(text(row ? field(row, 'definition') : null))}\n`;
}

export async function pgSequenceDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT s.data_type::text AS data_type, s.start_value::text AS start, s.min_value::text AS min, s.max_value::text AS max,
            s.increment_by::text AS increment, s.cache_size::text AS cache, s.cycle,
            (SELECT format('%I.%I.%I', tn.nspname, t.relname, a.attname)
             FROM pg_depend d
             JOIN pg_class t ON t.oid = d.refobjid
             JOIN pg_namespace tn ON tn.oid = t.relnamespace
             JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
             WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
               AND d.objid = to_regclass(format('%I.%I', $1::text, $2::text)) AND d.deptype = 'a' LIMIT 1) AS owned_by
     FROM pg_sequences s WHERE s.schemaname = $1::text AND s.sequencename = $2::text`,
    [schema, name],
  );
  if (!row) {
    throw new Error(`Sequence ${schema}.${name} no longer exists. Refresh the Connections view.`);
  }
  return buildPgCreateSequence({
    schema,
    name,
    dataType: text(field(row, 'data_type')),
    start: text(field(row, 'start')),
    min: text(field(row, 'min')),
    max: text(field(row, 'max')),
    increment: text(field(row, 'increment')),
    cache: text(field(row, 'cache')),
    cycle: flag(field(row, 'cycle')),
    ownedBy: textOrNull(field(row, 'owned_by')),
  });
}

async function domainDdl(adapter: DatabaseAdapter, schema: string, name: string, oid: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT format_type(t.typbasetype, t.typtypmod) AS base, t.typnotnull AS not_null, t.typdefault AS default_expr,
            CASE WHEN t.typcollation <> 0 AND t.typcollation <> bt.typcollation THEN quote_ident(co.collname) END AS collation
     FROM pg_type t JOIN pg_type bt ON bt.oid = t.typbasetype LEFT JOIN pg_collation co ON co.oid = t.typcollation
     WHERE t.oid = $1::oid`,
    [oid],
  );
  const checks = await catalogRows(
    adapter,
    `SELECT conname AS name, pg_get_constraintdef(oid, true) AS definition FROM pg_constraint
     WHERE contypid = $1::oid AND contype = 'c' ORDER BY conname`,
    [oid],
  );
  return buildPgCreateDomain({
    schema,
    name,
    baseType: text(row ? field(row, 'base') : null),
    collation: row ? textOrNull(field(row, 'collation')) : null,
    defaultExpr: row ? textOrNull(field(row, 'default_expr')) : null,
    notNull: row ? flag(field(row, 'not_null')) : false,
    checks: checks.map((c) => ({ name: text(field(c, 'name')), definition: text(field(c, 'definition')) })),
  });
}

/** CREATE TYPE for enums, composite and range types, CREATE DOMAIN for domains. */
export async function pgTypeDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const [type] = await catalogRows(
    adapter,
    `SELECT t.oid::text AS oid, t.typtype::text AS typtype, t.typrelid::text AS relid
     FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 AND t.typname = $2`,
    [schema, name],
  );
  if (!type) {
    throw new Error(`Type ${schema}.${name} no longer exists. Refresh the Connections view.`);
  }
  const oid = text(field(type, 'oid'));
  switch (text(field(type, 'typtype'))) {
    case 'e': {
      const labels = await catalogRows(adapter, `SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = $1::oid ORDER BY enumsortorder`, [oid]);
      return buildPgCreateEnum(schema, name, labels.map((l) => text(field(l, 'label'))));
    }
    case 'd':
      return domainDdl(adapter, schema, name, oid);
    case 'c': {
      const attributes = await catalogRows(
        adapter,
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
         WHERE attrelid = $1::oid AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
        [text(field(type, 'relid'))],
      );
      return buildPgCreateComposite(schema, name, attributes.map((a) => ({ name: text(field(a, 'name')), type: text(field(a, 'type')) })));
    }
    case 'r': {
      const [range] = await catalogRows(
        adapter,
        `SELECT format_type(rngsubtype, NULL) AS subtype, CASE WHEN rngsubdiff::oid <> 0 THEN rngsubdiff::regproc::text END AS diff
         FROM pg_range WHERE rngtypid = $1::oid`,
        [oid],
      );
      return buildPgCreateRange(schema, name, text(range ? field(range, 'subtype') : null), range ? textOrNull(field(range, 'diff')) : null);
    }
    default:
      throw new Error(`${schema}.${name} is a base type; Data Studio cannot generate its definition.`);
  }
}

/** An index, or the constraint that created it (primary key, unique, exclude). */
export async function pgIndexDdl(adapter: DatabaseAdapter, schema: string, name: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT pg_get_indexdef(i.oid) AS definition, con.conname AS constraint_name, t.relname AS table_name,
            pg_get_constraintdef(con.oid, true) AS constraint_def
     FROM pg_class i
     JOIN pg_namespace n ON n.oid = i.relnamespace
     JOIN pg_index x ON x.indexrelid = i.oid
     JOIN pg_class t ON t.oid = x.indrelid
     LEFT JOIN pg_constraint con ON con.conindid = i.oid AND con.conrelid = x.indrelid
     WHERE n.nspname = $1 AND i.relname = $2 AND i.relkind IN ('i', 'I')`,
    [schema, name],
  );
  if (!row) {
    throw new Error(`Index ${schema}.${name} no longer exists. Refresh the Connections view.`);
  }
  const constraint = textOrNull(field(row, 'constraint_name'));
  return constraint
    ? buildPgAddConstraint(schema, text(field(row, 'table_name')), constraint, text(field(row, 'constraint_def')))
    : joinStatements([text(field(row, 'definition'))]);
}

export async function pgTriggerDdl(adapter: DatabaseAdapter, schema: string, table: string, name: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT pg_get_triggerdef(tg.oid, true) AS definition FROM pg_trigger tg
     WHERE tg.tgrelid = to_regclass(format('%I.%I', $1::text, $2::text)) AND tg.tgname = $3 AND NOT tg.tgisinternal`,
    [schema, table, name],
  );
  if (!row) {
    throw new Error(`Trigger ${name} on ${schema}.${table} no longer exists. Refresh the Connections view.`);
  }
  return joinStatements([text(field(row, 'definition'))]);
}

export async function pgConstraintDdl(adapter: DatabaseAdapter, schema: string, table: string, name: string): Promise<string> {
  const [row] = await catalogRows(
    adapter,
    `SELECT pg_get_constraintdef(c.oid, true) AS definition FROM pg_constraint c
     WHERE c.conrelid = to_regclass(format('%I.%I', $1::text, $2::text)) AND c.conname = $3`,
    [schema, table, name],
  );
  if (!row) {
    throw new Error(`Constraint ${name} on ${schema}.${table} no longer exists. Refresh the Connections view.`);
  }
  return buildPgAddConstraint(schema, table, name, text(field(row, 'definition')));
}
