import type { Dialect } from '../shared/types';

/** A token of SQL text. Comments and whitespace are dropped. */
export type TokenKind = 'word' | 'quoted' | 'string' | 'number' | 'param' | 'punct';

export interface Token {
  readonly kind: TokenKind;
  /** Text as written. */
  readonly text: string;
  /** Unquoted name for `quoted` tokens; the text otherwise. */
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

/** A skipped span of comment or string text. */
interface Skipped {
  readonly start: number;
  readonly end: number;
  /** False when the string or comment runs to the end of the text unterminated. */
  readonly closed: boolean;
}

interface Span {
  readonly end: number;
  readonly closed: boolean;
}

interface QuoteRule {
  readonly open: string;
  readonly close: string;
  readonly kind: 'quoted' | 'string';
}

const QUOTES: Readonly<Record<Dialect, readonly QuoteRule[]>> = {
  postgres: [
    { open: "'", close: "'", kind: 'string' },
    { open: '"', close: '"', kind: 'quoted' },
  ],
  mysql: [
    { open: "'", close: "'", kind: 'string' },
    { open: '"', close: '"', kind: 'string' },
    { open: '`', close: '`', kind: 'quoted' },
  ],
  duckdb: [
    { open: "'", close: "'", kind: 'string' },
    { open: '"', close: '"', kind: 'quoted' },
    { open: '`', close: '`', kind: 'quoted' },
  ],
  sqlite: [
    { open: "'", close: "'", kind: 'string' },
    { open: '"', close: '"', kind: 'quoted' },
    { open: '`', close: '`', kind: 'quoted' },
    { open: '[', close: ']', kind: 'quoted' },
  ],
};

const WORD_START = /[A-Za-z_\u0080-￿]/;
const WORD_PART = /[\w$\u0080-￿]/;
const DOLLAR_TAG = /^\$([A-Za-z_][\w]*)?\$/;

/** Index just past a quoted section opened at `i`; doubled close characters are escapes. */
function skipQuoted(sql: string, i: number, rule: QuoteRule, backslash: boolean): Span {
  let j = i + 1;
  while (j < sql.length) {
    const ch = sql[j];
    if (backslash && ch === '\\') {
      j += 2;
    } else if (ch === rule.close) {
      if (rule.close !== ']' && sql[j + 1] === rule.close) {
        j += 2;
      } else {
        return { end: j + 1, closed: true };
      }
    } else {
      j += 1;
    }
  }
  return { end: sql.length, closed: false };
}

/** Index just past a block comment opened at `i`. PostgreSQL and DuckDB nest block comments. */
function skipBlockComment(sql: string, i: number, nested: boolean): Span {
  let depth = 0;
  let j = i;
  while (j < sql.length) {
    if (sql.startsWith('/*', j)) {
      depth = nested || depth === 0 ? depth + 1 : depth;
      j += 2;
    } else if (sql.startsWith('*/', j)) {
      depth -= 1;
      j += 2;
      if (depth === 0) return { end: j, closed: true };
    } else {
      j += 1;
    }
  }
  return { end: sql.length, closed: false };
}

function lineEnd(sql: string, i: number): number {
  const end = sql.indexOf('\n', i);
  return end === -1 ? sql.length : end;
}

/** Comment span starting at `i`, if one starts there. */
function commentAt(sql: string, i: number, dialect: Dialect): Skipped | null {
  if (sql.startsWith('--', i) || (dialect === 'mysql' && sql[i] === '#')) {
    const end = lineEnd(sql, i);
    return { start: i, end, closed: end < sql.length };
  }
  if (sql.startsWith('/*', i)) {
    return { start: i, ...skipBlockComment(sql, i, dialect === 'postgres' || dialect === 'duckdb') };
  }
  return null;
}

function unquoteValue(text: string, rule: QuoteRule): string {
  const closed = text.length >= 2 && text.endsWith(rule.close);
  const inner = text.slice(1, closed ? -1 : undefined);
  return rule.close === ']' ? inner : inner.split(rule.close + rule.close).join(rule.close);
}

function readWord(sql: string, i: number): number {
  let j = i + 1;
  while (j < sql.length && WORD_PART.test(sql[j])) j += 1;
  return j;
}

interface Scanned {
  readonly token: Token;
  readonly closed: boolean;
}

/** Token starting at `i` (never a comment or whitespace). */
function tokenAt(sql: string, i: number, dialect: Dialect): Scanned {
  const ch = sql[i];
  const make = (kind: TokenKind, end: number, value?: string, closed = true): Scanned => {
    const text = sql.slice(i, end);
    return { token: { kind, text, value: value ?? text, start: i, end }, closed };
  };
  const rule = QUOTES[dialect].find((q) => q.open === ch);
  if (rule) {
    const span = skipQuoted(sql, i, rule, dialect === 'mysql' && rule.kind === 'string');
    const text = sql.slice(i, span.end);
    return make(rule.kind, span.end, rule.kind === 'quoted' ? unquoteValue(text, rule) : undefined, span.closed);
  }
  if (ch === '$' && (dialect === 'postgres' || dialect === 'duckdb')) {
    const tag = DOLLAR_TAG.exec(sql.slice(i, i + 64));
    if (tag) {
      const close = sql.indexOf(tag[0], i + tag[0].length);
      return close === -1 ? make('string', sql.length, undefined, false) : make('string', close + tag[0].length);
    }
  }
  // DuckDB: the colon in {'a':b}, [1:n] and `alias:expression` separates; it does not name a parameter.
  const separator = ch === ':' && dialect === 'duckdb' && /['"\w\][]/.test(sql[i - 1] ?? '');
  if (!separator && (ch === '$' || ch === ':' || ch === '@') && i + 1 < sql.length && WORD_PART.test(sql[i + 1]) && sql[i - 1] !== ':') {
    return make('param', readWord(sql, i));
  }
  if (ch === '?') return make('param', i + 1);
  if (/[0-9]/.test(ch)) {
    let j = i + 1;
    while (j < sql.length && /[\w.]/.test(sql[j])) j += 1;
    return make('number', j);
  }
  if (WORD_START.test(ch)) return make('word', readWord(sql, i));
  return make('punct', i + 1);
}

interface Scan {
  readonly tokens: readonly Token[];
  readonly skipped: readonly Skipped[];
}

function scan(sql: string, dialect: Dialect): Scan {
  const tokens: Token[] = [];
  const skipped: Skipped[] = [];
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) {
      i += 1;
      continue;
    }
    const comment = commentAt(sql, i, dialect);
    if (comment) {
      skipped.push(comment);
      i = Math.max(comment.end, i + 1);
      continue;
    }
    const { token, closed } = tokenAt(sql, i, dialect);
    if (token.kind === 'string') skipped.push({ start: token.start, end: token.end, closed });
    tokens.push(token);
    i = token.end;
  }
  return { tokens, skipped };
}

/** Splits SQL into tokens, skipping whitespace and comments. Unterminated strings and comments run to the end. */
export function tokenize(sql: string, dialect: Dialect): Token[] {
  return [...scan(sql, dialect).tokens];
}

/** True when `offset` is inside a string literal or comment (where completion should stay quiet). */
export function insideStringOrComment(sql: string, offset: number, dialect: Dialect): boolean {
  return scan(sql, dialect).skipped.some((s) => offset > s.start && (offset < s.end || (!s.closed && offset === s.end)));
}
