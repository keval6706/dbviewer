/**
 * Finds query parameters in SQL text. Pure (no vscode import) so it can be unit tested.
 *
 * Styles:
 * - `:name` on every database;
 * - `$1`, `$2` … on PostgreSQL and DuckDB (one value per number), and DuckDB's `$name`;
 * - `?` on MySQL, SQLite and DuckDB (one value per mark, numbered in order), and `?NNN` on the last two.
 *
 * Never parameters: anything inside comments, string literals, quoted identifiers or dollar-quoted
 * bodies; `::type` casts and `:=`; a colon glued to a word (array slices like `a[lo:hi]`) or that separates
 * struct keys or slice bounds in DuckDB; `?`, `?|`
 * and `?&` on PostgreSQL (jsonb operators); `$n` inside CREATE FUNCTION / PROCEDURE and PREPARE,
 * where it names an argument.
 */
import type { Dialect } from '../../shared/types';
import { blankCommentsAndStrings } from '../../sql/statementSafety';
import { separatorColons } from './duckdbColons';

export interface ParameterOccurrence {
  /** `name` for `:name`, `$1` for `$1`, `?1` for the first `?`. */
  readonly name: string;
  /** Offset of the sigil (`:`, `$`, `?`) in the original text. */
  readonly start: number;
  /** Offset just past the parameter. */
  readonly end: number;
  /** Type written next to the parameter (`$1::int`, `CAST(? AS DATE)`), for the prompt. */
  readonly typeHint: string | undefined;
}

export interface ParameterScan {
  readonly occurrences: readonly ParameterOccurrence[];
  /** Highest `?` number used, so the next statement's bare `?` continues from it. */
  readonly lastPositional: number;
}

const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
const DIGIT = /[0-9]/;
/** A colon right after one of these belongs to something else (cast, slice, label). */
const GLUED_BEFORE = /[A-Za-z0-9_$:\]]/;
/** A `$` right after one of these is part of an identifier (`a$1`). */
const IDENT_BEFORE = /[A-Za-z0-9_$]/;
/** Statements where `$n` refers to a routine or prepared-statement argument. */
const ARGUMENT_CONTEXT = /^\s*(?:create\s+(?:or\s+replace\s+)?(?:function|procedure)|prepare)\b/i;

const TYPE_NAME = String.raw`[A-Za-z_][\w.]*(?:\s+(?:precision|varying|unsigned|signed|zone))*(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\s*\[\])?`;
const CAST_SUFFIX = new RegExp(String.raw`^\s*::\s*(${TYPE_NAME})`);
const CAST_AS = new RegExp(String.raw`^\s+as\s+(${TYPE_NAME})\s*\)`, 'i');
const CAST_OPEN = /\bcast\s*\(\s*$/i;

function typeHint(scan: string, start: number, end: number): string | undefined {
  const after = scan.slice(end, end + 80);
  const suffix = CAST_SUFFIX.exec(after);
  if (suffix) {
    return suffix[1];
  }
  return CAST_OPEN.test(scan.slice(Math.max(0, start - 20), start)) ? CAST_AS.exec(after)?.[1] : undefined;
}

function runEnd(scan: string, from: number, pattern: RegExp): number {
  let end = from;
  while (end < scan.length && pattern.test(scan[end])) {
    end += 1;
  }
  return end;
}

interface Found {
  readonly name: string;
  readonly end: number;
  readonly lastPositional: number;
}

function namedAt(scan: string, i: number, last: number): Found | undefined {
  if (!NAME_START.test(scan[i + 1] ?? '') || (i > 0 && GLUED_BEFORE.test(scan[i - 1]))) {
    return undefined;
  }
  const end = runEnd(scan, i + 2, NAME_CHAR);
  return { name: scan.slice(i + 1, end), end, lastPositional: last };
}

function dollarAt(scan: string, i: number, last: number): Found | undefined {
  if (!DIGIT.test(scan[i + 1] ?? '') || (i > 0 && IDENT_BEFORE.test(scan[i - 1]))) {
    return undefined;
  }
  const end = runEnd(scan, i + 1, DIGIT);
  return NAME_CHAR.test(scan[end] ?? '') ? undefined : { name: scan.slice(i, end), end, lastPositional: last };
}

/** DuckDB's own named parameters, `$name`. */
function dollarNameAt(scan: string, i: number, last: number): Found | undefined {
  if (!NAME_START.test(scan[i + 1] ?? '') || (i > 0 && IDENT_BEFORE.test(scan[i - 1]))) {
    return undefined;
  }
  const end = runEnd(scan, i + 2, NAME_CHAR);
  return { name: scan.slice(i, end), end, lastPositional: last };
}

function questionAt(scan: string, i: number, last: number, numbered: boolean): Found {
  const end = numbered ? runEnd(scan, i + 1, DIGIT) : i + 1;
  const number = end > i + 1 ? Number(scan.slice(i + 1, end)) : last + 1;
  return { name: `?${number}`, end, lastPositional: Math.max(last, number) };
}

function parameterAt(scan: string, i: number, dialect: Dialect, last: number, dollars: boolean): Found | undefined {
  const ch = scan[i];
  if (ch === ':') return namedAt(scan, i, last);
  if (ch === '$' && dollars) return dollarAt(scan, i, last) ?? (dialect === 'duckdb' ? dollarNameAt(scan, i, last) : undefined);
  if (ch === '?' && dialect !== 'postgres') return questionAt(scan, i, last, dialect === 'sqlite' || dialect === 'duckdb');
  return undefined;
}

/** Every parameter in order of appearance. `lastPositional` is the highest `?` number of earlier statements. */
export function scanParameters(sql: string, dialect: Dialect, lastPositional = 0): ParameterScan {
  const scan = blankCommentsAndStrings(sql, dialect === 'mysql');
  const dollars = (dialect === 'postgres' || dialect === 'duckdb') && !ARGUMENT_CONTEXT.test(scan);
  const separators = dialect === 'duckdb' ? separatorColons(sql, scan) : undefined;
  const occurrences: ParameterOccurrence[] = [];
  let last = lastPositional;
  let i = 0;
  while (i < scan.length) {
    const found = separators?.has(i) ? undefined : parameterAt(scan, i, dialect, last, dollars);
    if (!found) {
      i += 1;
      continue;
    }
    occurrences.push({ name: found.name, start: i, end: found.end, typeHint: typeHint(scan, i, found.end) });
    last = found.lastPositional;
    i = found.end;
  }
  return { occurrences, lastPositional: last };
}

/** The parameter as the user wrote it: `:name`, `$1`, `?1`. */
export function parameterLabel(name: string): string {
  return name.startsWith('$') || name.startsWith('?') ? name : `:${name}`;
}
