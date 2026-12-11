import type { Dialect } from '../shared/types';
import { quoteIdentIfNeeded } from '../sql/identifiers';
import type { ScopedRef } from './sqlScope';

/** A table of the query with its column names, in table order. */
export interface StarSource {
  readonly ref: ScopedRef;
  readonly columns: readonly string[];
}

/** The name to qualify a table's columns with: its alias, or its name, as written in the query. */
export function refQualifier(ref: ScopedRef): string {
  return ref.aliasRaw ?? ref.tableRaw;
}

/**
 * The column list that replaces `*` (or `only.*`). Columns are qualified when the query has several tables, the table
 * has an alias, or the star was qualified. Null when any table's columns are unknown.
 */
export function expandStar(dialect: Dialect, sources: readonly StarSource[], only: ScopedRef | null): string | null {
  const targets = only ? sources.filter((s) => s.ref === only) : sources;
  if (targets.length === 0 || targets.some((s) => s.columns.length === 0)) return null;
  const qualify = only !== null || sources.length > 1 || targets.some((s) => s.ref.alias !== null);
  return targets
    .flatMap((s) => s.columns.map((c) => (qualify ? `${refQualifier(s.ref)}.${quoteIdentIfNeeded(dialect, c)}` : quoteIdentIfNeeded(dialect, c))))
    .join(', ');
}
