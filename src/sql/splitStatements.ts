/**
 * Splits SQL scripts into statements. Used by Run (statement at cursor, selection, file), the Run
 * code lenses, Run Script, the plan view and the safety checks, so all of them agree.
 */
import { INITIAL_BLOCK_STATE, insideBlock, onSymbol, onWord, type BlockState } from './compoundBlocks';
import { isWordChar, skipNonCode, skipSpaceAndComments, usesMysqlSyntax, wordEnd, type SqlSyntax } from './sqlLexer';

export interface StatementSpan {
  readonly text: string;
  /** Offset of the first non-blank character of the statement in the source. */
  readonly start: number;
  /** Offset just past the statement's last character (before any terminating delimiter). */
  readonly end: number;
}

/** `DELIMITER xx` on its own line, as the mysql command-line client accepts it. */
const DELIMITER_COMMAND = /[ \t]*delimiter[ \t]+(\S+)[ \t]*(?:(?:--[ \t]|#)[^\n]*)?(?:\r?\n|$)/iy;

function makeSpan(source: string, from: number, to: number, syntax: SqlSyntax): StatementSpan | undefined {
  const raw = source.slice(from, to);
  const leading = raw.length - raw.trimStart().length;
  const text = raw.trim();
  if (text.length === 0 || isOnlyComments(text, syntax)) {
    return undefined;
  }
  return { text, start: from + leading, end: from + leading + text.length };
}

/**
 * True when the text holds only comments, read with the same rules as the splitter (so a nested
 * PostgreSQL comment counts as one). MySQL runs the body of an executable comment (`/*! … *\/`),
 * so such text is not "only comments".
 */
function isOnlyComments(text: string, syntax: SqlSyntax): boolean {
  if (usesMysqlSyntax(syntax) && text.includes('/*!')) {
    return false;
  }
  return skipSpaceAndComments(text, 0, syntax) >= text.length;
}

/** The new delimiter and the offset after the command line, when a DELIMITER command starts at `i`. */
function delimiterCommand(source: string, i: number): { readonly delimiter: string; readonly next: number } | undefined {
  if (i > 0 && source[i - 1] !== '\n') {
    return undefined;
  }
  DELIMITER_COMMAND.lastIndex = i;
  const match = DELIMITER_COMMAND.exec(source);
  return match ? { delimiter: match[1], next: i + match[0].length } : undefined;
}

interface Scan {
  readonly start: number;
  readonly block: BlockState;
}

/** Appends the statement ending at `to` (if it holds code) to `spans` and starts the next one at `next`. */
function closeStatement(spans: StatementSpan[], scan: Scan, source: string, to: number, next: number, syntax: SqlSyntax): Scan {
  const span = makeSpan(source, scan.start, to, syntax);
  if (span) {
    spans.push(span);
  }
  return { start: next, block: INITIAL_BLOCK_STATE };
}

/** Feeds the word at `i` to the block tracker; numbers and qualified names (`t.end`, `@begin`) are not keywords. */
function feedWord(block: BlockState, source: string, i: number, end: number, syntax: SqlSyntax): BlockState {
  const keyword = /[A-Za-z_]/.test(source[i]) && source[i - 1] !== '.' && source[i - 1] !== '@';
  return keyword ? onWord(block, source.slice(i, end), source, end, syntax) : onSymbol(block, source[i], source[i + 1]);
}

/**
 * Splits a SQL script on top-level semicolons, ignoring those inside strings, quoted identifiers,
 * comments, Postgres dollar quotes and routine bodies (BEGIN … END; see compoundBlocks.ts).
 * MySQL syntax enables backslash escapes in strings, `#` comments and `DELIMITER` lines, which
 * switch the delimiter (and are not part of any statement), and turns off dollar quoting. Pass the
 * dialect so PostgreSQL and DuckDB rules apply too: nested block comments and `E'…'` strings.
 */
export function splitStatements(source: string, syntax: SqlSyntax = false): StatementSpan[] {
  // Local accumulator: copying the list per statement would be quadratic on large scripts.
  const spans: StatementSpan[] = [];
  const mysqlSyntax = usesMysqlSyntax(syntax);
  let scan: Scan = { start: 0, block: INITIAL_BLOCK_STATE };
  let delimiter = ';';
  let i = 0;
  while (i < source.length) {
    const command = mysqlSyntax ? delimiterCommand(source, i) : undefined;
    if (command) {
      scan = closeStatement(spans, scan, source, i, command.next, syntax);
      delimiter = command.delimiter;
      i = command.next;
      continue;
    }
    const skipped = skipNonCode(source, i, syntax);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    if (delimiter !== ';') {
      if (source.startsWith(delimiter, i)) {
        scan = closeStatement(spans, scan, source, i, i + delimiter.length, syntax);
        i += delimiter.length;
      } else {
        i += 1;
      }
      continue;
    }
    const ch = source[i];
    if (ch === ';' && !insideBlock(scan.block)) {
      scan = closeStatement(spans, scan, source, i, i + 1, syntax);
      i += 1;
    } else if (isWordChar(ch)) {
      const end = wordEnd(source, i);
      scan = { ...scan, block: feedWord(scan.block, source, i, end, syntax) };
      i = end;
    } else {
      scan = /\s/.test(ch) ? scan : { ...scan, block: onSymbol(scan.block, ch, source[i + 1]) };
      i += 1;
    }
  }
  closeStatement(spans, scan, source, source.length, source.length, syntax);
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
