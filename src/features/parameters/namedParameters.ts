/**
 * Finds `:name` query parameters in SQL text and rewrites them to driver placeholders.
 * Pure (no vscode import) so it can be unit tested.
 *
 * Not parameters: `::type` casts, `:=` assignments, anything inside comments, string literals,
 * quoted identifiers or dollar-quoted bodies, and a colon glued to a word (array slices like `a[lo:hi]`).
 */
import type { CellValue, Dialect } from '../../shared/types';
import { placeholder } from '../../sql/dialect';
import { blankCommentsAndStrings } from '../../sql/statementSafety';

export interface ParameterOccurrence {
  readonly name: string;
  /** Offset of the colon in the original text. */
  readonly start: number;
  /** Offset just past the name. */
  readonly end: number;
}

export interface BoundStatement {
  readonly sql: string;
  readonly params: readonly CellValue[];
}

const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
/** A colon right after one of these belongs to something else (cast, slice, label). */
const GLUED_BEFORE = /[A-Za-z0-9_$:\]]/;

/** Every `:name` occurrence in order of appearance. */
export function findParameters(sql: string, mysqlSyntax = false): ParameterOccurrence[] {
  const scan = blankCommentsAndStrings(sql, mysqlSyntax);
  const found: ParameterOccurrence[] = [];
  for (let i = 0; i < scan.length; i += 1) {
    if (scan[i] !== ':' || !NAME_START.test(scan[i + 1] ?? '')) {
      continue;
    }
    if (i > 0 && GLUED_BEFORE.test(scan[i - 1])) {
      continue;
    }
    let end = i + 2;
    while (end < scan.length && NAME_CHAR.test(scan[end])) {
      end += 1;
    }
    found.push({ name: sql.slice(i + 1, end), start: i, end });
    i = end - 1;
  }
  return found;
}

/** Distinct parameter names across the statements, in order of first appearance. */
export function parameterNames(statements: readonly string[], mysqlSyntax = false): string[] {
  const names = statements.flatMap((sql) => findParameters(sql, mysqlSyntax).map((p) => p.name));
  return [...new Set(names)];
}

/**
 * Rewrites `:name` to the dialect's placeholders and lists the values in placeholder order.
 * Every occurrence gets its own placeholder, even on PostgreSQL: the server infers each
 * placeholder's type from where it is used, so `id = :v OR name = :v` works with one text value.
 * Throws when a name has no value, so a statement never runs with a missing parameter.
 */
export function bindParameters(
  sql: string,
  dialect: Dialect,
  values: Readonly<Record<string, CellValue>>,
): BoundStatement {
  const occurrences = findParameters(sql, dialect === 'mysql');
  const params: CellValue[] = [];
  let out = '';
  let last = 0;
  for (const occurrence of occurrences) {
    if (!Object.prototype.hasOwnProperty.call(values, occurrence.name)) {
      throw new Error(`No value was given for the parameter :${occurrence.name}.`);
    }
    params.push(values[occurrence.name]);
    out += sql.slice(last, occurrence.start) + placeholder(dialect, params.length);
    last = occurrence.end;
  }
  return { sql: out + sql.slice(last), params };
}

/** The literal a user types to mean SQL NULL. */
export const NULL_LITERAL = 'NULL';

/** Turns what the user typed into a parameter value: the exact text `NULL` means null. */
export function parameterValue(input: string): CellValue {
  return input === NULL_LITERAL ? null : input;
}
