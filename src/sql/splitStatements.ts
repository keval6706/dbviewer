export interface StatementSpan {
  readonly text: string;
  /** Offset of the first non-blank character of the statement in the source. */
  readonly start: number;
  /** Offset just past the statement's last character (before any terminating semicolon). */
  readonly end: number;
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

function skipBlockComment(source: string, i: number): number {
  const close = source.indexOf('*/', i + 2);
  return close === -1 ? source.length : close + 2;
}

/** Index just past the token at `i` when it is a string or comment, otherwise -1. */
function skipNonCode(source: string, i: number, backslashEscapes: boolean): number {
  const ch = source[i];
  const next = source[i + 1];
  if (ch === "'") {
    return skipQuoted(source, i, "'", backslashEscapes);
  }
  if (ch === '"' || ch === '`') {
    return skipQuoted(source, i, ch, false);
  }
  if (ch === '-' && next === '-') {
    return skipToLineEnd(source, i);
  }
  if (ch === '#' && backslashEscapes) {
    return skipToLineEnd(source, i);
  }
  if (ch === '/' && next === '*') {
    return skipBlockComment(source, i);
  }
  if (ch === '$') {
    return skipDollarQuoted(source, i);
  }
  return -1;
}

function makeSpan(source: string, from: number, to: number): StatementSpan | undefined {
  const raw = source.slice(from, to);
  const leading = raw.length - raw.trimStart().length;
  const text = raw.trim();
  if (text.length === 0 || isOnlyComments(text)) {
    return undefined;
  }
  return { text, start: from + leading, end: from + leading + text.length };
}

function isOnlyComments(text: string): boolean {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
  return stripped.trim().length === 0;
}

/**
 * Splits a SQL script on top-level semicolons, ignoring those inside strings,
 * quoted identifiers, comments and Postgres dollar quotes.
 * `mysqlSyntax` enables backslash escapes in strings and `#` comments.
 */
export function splitStatements(source: string, mysqlSyntax = false): StatementSpan[] {
  const spans: StatementSpan[] = [];
  let statementStart = 0;
  let i = 0;
  while (i < source.length) {
    const skipped = skipNonCode(source, i, mysqlSyntax);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    if (source[i] === ';') {
      const span = makeSpan(source, statementStart, i);
      if (span) {
        spans.push(span);
      }
      statementStart = i + 1;
    }
    i += 1;
  }
  const tail = makeSpan(source, statementStart, source.length);
  if (tail) {
    spans.push(tail);
  }
  return spans;
}

/** The statement containing `offset`, or the nearest one before it. */
export function statementAt(spans: readonly StatementSpan[], offset: number): StatementSpan | undefined {
  let candidate: StatementSpan | undefined;
  for (const span of spans) {
    if (span.start <= offset) {
      candidate = span;
    }
    if (offset <= span.end + 1 && offset >= span.start) {
      return span;
    }
  }
  return candidate ?? spans[0];
}
