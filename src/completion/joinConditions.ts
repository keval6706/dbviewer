import type { Dialect } from '../shared/types';
import { qualifiedNameIfNeeded, quoteIdentIfNeeded } from '../sql/identifiers';
import { NOT_ALIAS } from './sqlKeywords';
import type { ScopedRef } from './sqlScope';
import { refQualifier } from './starExpansion';

/** A foreign key from a child table's columns to a parent table's columns, in key order. */
export interface FkEdge {
  readonly name: string;
  readonly childSchema: string;
  readonly childTable: string;
  readonly columns: readonly string[];
  readonly parentSchema: string;
  readonly parentTable: string;
  readonly refColumns: readonly string[];
}

export interface JoinCondition {
  /** e.g. `c.id = o.customer_id`. */
  readonly text: string;
  readonly fk: string;
}

export interface JoinTableSuggestion {
  readonly schema: string;
  readonly table: string;
  readonly alias: string;
  readonly condition: string;
  /** `table alias ON condition`. */
  readonly insertText: string;
  readonly fk: string;
}

const isQuoted = (raw: string | null): boolean => !!raw && /^["`[]/.test(raw);

/** Same name, as the database would resolve it: quoted names exactly, bare names ignoring case. */
function sameName(written: string, writtenRaw: string | null, catalog: string): boolean {
  return isQuoted(writtenRaw) ? written === catalog : written.toLowerCase() === catalog.toLowerCase();
}

/** Whether a query table is the catalog table `schema.table`. */
export function refIs(ref: ScopedRef, schema: string, table: string, defaultSchema: string): boolean {
  if (ref.kind !== 'table') return false;
  const schemaMatches = ref.schema === null ? defaultSchema.toLowerCase() === schema.toLowerCase() : sameName(ref.schema, ref.schemaRaw, schema);
  return schemaMatches && sameName(ref.table, ref.tableRaw, table);
}

/** `a.x = b.y [AND …]` pairing `leftColumns` of `left` with `rightColumns` of `right`. */
function equalities(dialect: Dialect, left: string, leftColumns: readonly string[], right: string, rightColumns: readonly string[]): string {
  return leftColumns
    .map((c, i) => `${left}.${quoteIdentIfNeeded(dialect, c)} = ${right}.${quoteIdentIfNeeded(dialect, rightColumns[i] ?? c)}`)
    .join(' AND ');
}

/** ON conditions joining `joined` to the query's other tables, from foreign keys in either direction. */
export function joinConditions(
  dialect: Dialect,
  joined: ScopedRef,
  others: readonly ScopedRef[],
  edges: readonly FkEdge[],
  defaultSchema: string,
): JoinCondition[] {
  const left = refQualifier(joined);
  const found = others.flatMap((other) =>
    edges.flatMap((edge): JoinCondition[] => {
      const right = refQualifier(other);
      const conditions: JoinCondition[] = [];
      if (refIs(joined, edge.childSchema, edge.childTable, defaultSchema) && refIs(other, edge.parentSchema, edge.parentTable, defaultSchema)) {
        conditions.push({ text: equalities(dialect, left, edge.columns, right, edge.refColumns), fk: edge.name });
      }
      if (refIs(joined, edge.parentSchema, edge.parentTable, defaultSchema) && refIs(other, edge.childSchema, edge.childTable, defaultSchema)) {
        conditions.push({ text: equalities(dialect, left, edge.refColumns, right, edge.columns), fk: edge.name });
      }
      return conditions;
    }),
  );
  return dedupe(found, (c) => c.text);
}

function dedupe<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Short alias from the initials of a table name's words, avoiding `taken` names (lower case) and keywords. */
export function makeAlias(table: string, taken: ReadonlySet<string>): string {
  const words = table.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter((w) => /^[A-Za-z]/.test(w));
  const base = words.map((w) => w[0].toLowerCase()).join('') || 't';
  const free = (name: string): boolean => !taken.has(name) && !NOT_ALIAS.has(name);
  if (free(base)) return base;
  let n = 2;
  while (!free(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

interface Candidate {
  readonly schema: string;
  readonly table: string;
  readonly fk: string;
  /** Columns of the new table, and the matching columns of the table already in the query. */
  readonly newColumns: readonly string[];
  readonly existingColumns: readonly string[];
  readonly existing: ScopedRef;
}

function candidates(existing: readonly ScopedRef[], edges: readonly FkEdge[], defaultSchema: string): Candidate[] {
  return edges.flatMap((edge) =>
    existing.flatMap((ref): Candidate[] => {
      const found: Candidate[] = [];
      if (refIs(ref, edge.childSchema, edge.childTable, defaultSchema)) {
        found.push({ schema: edge.parentSchema, table: edge.parentTable, fk: edge.name, newColumns: edge.refColumns, existingColumns: edge.columns, existing: ref });
      }
      if (refIs(ref, edge.parentSchema, edge.parentTable, defaultSchema)) {
        found.push({ schema: edge.childSchema, table: edge.childTable, fk: edge.name, newColumns: edge.columns, existingColumns: edge.refColumns, existing: ref });
      }
      return found;
    }),
  );
}

/** Tables related by a foreign key to a table already in the query, as `table alias ON condition` to insert after JOIN. */
export function joinTableSuggestions(
  dialect: Dialect,
  existing: readonly ScopedRef[],
  edges: readonly FkEdge[],
  defaultSchema: string,
): JoinTableSuggestion[] {
  const taken = new Set(existing.flatMap((r) => [r.alias, r.table].filter((n): n is string => !!n).map((n) => n.toLowerCase())));
  const suggestions = candidates(existing, edges, defaultSchema).map((c): JoinTableSuggestion => {
    const alias = makeAlias(c.table, taken);
    const condition = equalities(dialect, alias, c.newColumns, refQualifier(c.existing), c.existingColumns);
    const name = c.schema === defaultSchema ? quoteIdentIfNeeded(dialect, c.table) : qualifiedNameIfNeeded(dialect, c.schema, c.table);
    return { schema: c.schema, table: c.table, alias, condition, insertText: `${name} ${alias} ON ${condition}`, fk: c.fk };
  });
  return dedupe(suggestions, (s) => s.insertText);
}
