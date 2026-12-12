/**
 * Binds query parameters (`:name`, PostgreSQL/DuckDB `$n`, MySQL/SQLite/DuckDB `?`; see scanParameters.ts) by
 * rewriting them to driver placeholders. Pure (no vscode import) so it can be unit tested.
 */
import type { CellValue, Dialect } from '../../shared/types';
import { placeholder } from '../../sql/dialect';
import { mysqlLiteral } from './mysqlLiteral';
import { parameterLabel, scanParameters, type ParameterOccurrence } from './scanParameters';

export { parameterLabel, type ParameterOccurrence } from './scanParameters';

export interface BoundStatement {
  readonly sql: string;
  readonly params: readonly CellValue[];
}

/** One parameter to ask for. */
export interface ParameterSpec {
  /** Key in the values map: `name`, `$1` or `?1`. */
  readonly name: string;
  /** As written in SQL: `:name`, `$1`, `?1`. */
  readonly label: string;
  /** Type written next to it in the SQL, if any. */
  readonly typeHint: string | undefined;
}

/** Every parameter in order of appearance; positional `?` numbers start after `lastPositional`. */
export function findParameters(sql: string, dialect: Dialect = 'postgres', lastPositional = 0): readonly ParameterOccurrence[] {
  return scanParameters(sql, dialect, lastPositional).occurrences;
}

/** Occurrences per statement, with `?` numbered on across statements. */
function scanAll(statements: readonly string[], dialect: Dialect): readonly (readonly ParameterOccurrence[])[] {
  let last = 0;
  return statements.map((sql) => {
    const scan = scanParameters(sql, dialect, last);
    last = scan.lastPositional;
    return scan.occurrences;
  });
}

/** Distinct parameters across the statements, in order of first appearance, with the first type hint seen. */
export function parameterSpecs(statements: readonly string[], dialect: Dialect = 'postgres'): readonly ParameterSpec[] {
  const occurrences = scanAll(statements, dialect).flat();
  const names = [...new Set(occurrences.map((o) => o.name))];
  return names.map((name) => ({
    name,
    label: parameterLabel(name),
    typeHint: occurrences.find((o) => o.name === name && o.typeHint)?.typeHint,
  }));
}

/** Distinct parameter names across the statements, in order of first appearance. */
export function parameterNames(statements: readonly string[], dialect: Dialect = 'postgres'): string[] {
  return parameterSpecs(statements, dialect).map((spec) => spec.name);
}

function valueOf(values: Readonly<Record<string, CellValue>>, name: string): CellValue {
  if (!Object.prototype.hasOwnProperty.call(values, name)) {
    throw new Error(`No value was given for the parameter ${parameterLabel(name)}.`);
  }
  return values[name];
}

/** The driver fills in `?` without looking at quotes, so any `?` left in a string or comment would be taken too. */
function hasStrayQuestionMark(sql: string, occurrences: readonly ParameterOccurrence[]): boolean {
  const marks = sql.split('?').length - 1;
  const placeholders = occurrences.filter((o) => sql[o.start] === '?').length;
  return marks > placeholders;
}

function bindOccurrences(sql: string, dialect: Dialect, values: Readonly<Record<string, CellValue>>, occurrences: readonly ParameterOccurrence[]): BoundStatement {
  if (occurrences.length === 0) {
    return { sql, params: [] };
  }
  const params = occurrences.map((o) => valueOf(values, o.name));
  // MySQL placeholders are filled in by the driver on the client anyway; doing it here keeps a
  // literal `?` in a string or comment intact.
  const inline = dialect === 'mysql' && hasStrayQuestionMark(sql, occurrences);
  const pieces = occurrences.map((o, index) => {
    const previousEnd = index === 0 ? 0 : occurrences[index - 1].end;
    const replacement = inline ? mysqlLiteral(params[index]) : placeholder(dialect, index + 1);
    return sql.slice(previousEnd, o.start) + replacement;
  });
  const tail = sql.slice(occurrences[occurrences.length - 1].end);
  return { sql: pieces.join('') + tail, params: inline ? [] : params };
}

/**
 * Rewrites parameters to the dialect's placeholders and lists the values in placeholder order.
 * Every occurrence gets its own placeholder, even on PostgreSQL and DuckDB: the server infers each
 * placeholder's type from where it is used, so `id = :v OR name = :v` works with one text value.
 * Throws when a parameter has no value, so a statement never runs with a missing parameter.
 */
export function bindParameters(sql: string, dialect: Dialect, values: Readonly<Record<string, CellValue>>, lastPositional = 0): BoundStatement {
  return bindOccurrences(sql, dialect, values, findParameters(sql, dialect, lastPositional));
}

/** Binds several statements run together, with `?` numbered on across them as the prompt asked for them. */
export function bindAllParameters(statements: readonly string[], dialect: Dialect, values: Readonly<Record<string, CellValue>>): readonly BoundStatement[] {
  const scans = scanAll(statements, dialect);
  return statements.map((sql, index) => bindOccurrences(sql, dialect, values, scans[index]));
}

/** The literal a user types to mean SQL NULL. */
export const NULL_LITERAL = 'NULL';

/** Turns what the user typed into a parameter value: the exact text `NULL` means null. */
export function parameterValue(input: string): CellValue {
  return input === NULL_LITERAL ? null : input;
}
