/**
 * Low-level helpers for scanning SQL text: skipping strings, quoted identifiers, comments and
 * PostgreSQL dollar quotes, and reading words. Pure, offsets only.
 */
import type { Dialect } from '../shared/types';

/**
 * A dialect, or just whether the text uses MySQL's lexical rules. `true` means MySQL; `false` means
 * the rules every other dialect shares, without the PostgreSQL/DuckDB-only ones (nested block
 * comments, `E'…'` escape strings), which are on only when the dialect is named.
 */
export type SqlSyntax = Dialect | boolean;

export function usesMysqlSyntax(syntax: SqlSyntax): boolean {
  return syntax === true || syntax === 'mysql';
}

/** PostgreSQL and DuckDB nest block comments and read `E'…'` strings with backslash escapes. */
function usesPostgresSyntax(syntax: SqlSyntax): boolean {
  return syntax === 'postgres' || syntax === 'duckdb';
}

/** Returns the index just past a quoted section that starts at `i`, honouring doubled quotes and backslash escapes. */
function skipQuoted(source: string, i: number, quote: string, backslashEscapes: boolean): number {
  let j = i + 1;
  while (j < source.length) {
    const ch = source[j];
    if (backslashEscapes && ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === quote) {
      if (source[j + 1] === quote) {
        j += 2;
        continue;
      }
      return j + 1;
    }
    j += 1;
  }
  return source.length;
}

/** Postgres dollar-quoted strings: $tag$ ... $tag$. Returns -1 when `i` does not start one. */
function skipDollarQuoted(source: string, i: number): number {
  const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(source.slice(i, i + 64));
  if (!match) {
    return -1;
  }
  const tag = match[0];
  const close = source.indexOf(tag, i + tag.length);
  return close === -1 ? source.length : close + tag.length;
}

function skipToLineEnd(source: string, i: number): number {
  const newline = source.indexOf('\n', i);
  return newline === -1 ? source.length : newline + 1;
}

/** Index just past the block comment opened at `i`; with `nested`, inner `/*` must be closed too. */
function skipBlockComment(source: string, i: number, nested: boolean): number {
  if (!nested) {
    const close = source.indexOf('*/', i + 2);
    return close === -1 ? source.length : close + 2;
  }
  let depth = 1;
  let j = i + 2;
  while (j < source.length) {
    if (source[j] === '/' && source[j + 1] === '*') {
      depth += 1;
      j += 2;
    } else if (source[j] === '*' && source[j + 1] === '/') {
      depth -= 1;
      j += 2;
      if (depth === 0) {
        return j;
      }
    } else {
      j += 1;
    }
  }
  return source.length;
}

/** True when the quote at `i` opens a PostgreSQL escape string: `E'…'`, with E not ending a longer word. */
function opensEscapeString(source: string, i: number): boolean {
  const prefix = source[i - 1];
  return (prefix === 'E' || prefix === 'e') && !isWordChar(source[i - 2]);
}

/**
 * Index just past the token at `i` when it is a string, quoted identifier or comment, otherwise -1.
 * MySQL syntax enables backslash escapes in '…' and "…" strings and `#` comments, and turns off
 * dollar quoting (in MySQL `$` is an ordinary identifier character). PostgreSQL and DuckDB nest
 * block comments and honour backslash escapes in `E'…'` strings.
 */
export function skipNonCode(source: string, i: number, syntax: SqlSyntax): number {
  const mysqlSyntax = usesMysqlSyntax(syntax);
  const ch = source[i];
  const next = source[i + 1];
  if (ch === "'") {
    return skipQuoted(source, i, "'", mysqlSyntax || (usesPostgresSyntax(syntax) && opensEscapeString(source, i)));
  }
  if (ch === '"') {
    return skipQuoted(source, i, ch, mysqlSyntax);
  }
  if (ch === '`') {
    return skipQuoted(source, i, ch, false);
  }
  if (ch === '-' && next === '-') {
    return skipToLineEnd(source, i);
  }
  if (ch === '#' && mysqlSyntax) {
    return skipToLineEnd(source, i);
  }
  if (ch === '/' && next === '*') {
    return skipBlockComment(source, i, usesPostgresSyntax(syntax));
  }
  if (ch === '$' && !mysqlSyntax) {
    return skipDollarQuoted(source, i);
  }
  return -1;
}

const WORD_CHAR = /[A-Za-z0-9_$]/;

/** Index just past the identifier-like run (letters, digits, `_`, `$`) starting at `i`. */
export function wordEnd(source: string, i: number): number {
  let j = i;
  while (j < source.length && WORD_CHAR.test(source[j])) {
    j += 1;
  }
  return j;
}

export function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/** Index of the next character that is not whitespace or a comment, from `i`. */
export function skipSpaceAndComments(source: string, i: number, syntax: SqlSyntax): number {
  const mysqlSyntax = usesMysqlSyntax(syntax);
  let j = i;
  while (j < source.length) {
    if (/\s/.test(source[j])) {
      j += 1;
      continue;
    }
    const isComment = (source[j] === '-' && source[j + 1] === '-') || (source[j] === '/' && source[j + 1] === '*') || (mysqlSyntax && source[j] === '#');
    if (!isComment) {
      return j;
    }
    j = skipNonCode(source, j, syntax);
  }
  return j;
}

/**
 * True when a parenthesised list starts at `i` (after spaces) and holds a top-level comma,
 * as in the `IF(a, b, c)` and `REPEAT(s, n)` functions, unlike a condition such as `IF (a > 1) THEN`.
 */
export function startsArgumentList(source: string, i: number, syntax: SqlSyntax): boolean {
  let j = skipSpaceAndComments(source, i, syntax);
  if (source[j] !== '(') {
    return false;
  }
  let depth = 0;
  while (j < source.length) {
    const skipped = skipNonCode(source, j, syntax);
    if (skipped !== -1) {
      j = skipped;
      continue;
    }
    const ch = source[j];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 1) return true;
    if (depth === 0) return false;
    j += 1;
  }
  return false;
}
