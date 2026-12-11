/**
 * Tracks BEGIN … END nesting in routine definitions so the statement splitter does not split on
 * the semicolons inside them:
 * - MySQL CREATE PROCEDURE / FUNCTION / TRIGGER / EVENT with compound bodies (BEGIN … END,
 *   IF … END IF, LOOP, WHILE, REPEAT, CASE, labels);
 * - PostgreSQL CREATE FUNCTION / PROCEDURE … BEGIN ATOMIC … END;
 * - SQLite CREATE TRIGGER … BEGIN … END.
 * Only statements that start with CREATE and name one of those object kinds are tracked, so a
 * transaction `BEGIN;` elsewhere is untouched. Pure: every step returns a new state.
 */
import { skipSpaceAndComments, startsArgumentList, wordEnd } from './sqlLexer';

export interface BlockState {
  /** First word of the statement, lower case. */
  readonly first: string | undefined;
  /** The statement creates a routine, trigger or event, so blocks are tracked. */
  readonly routine: boolean;
  readonly depth: number;
  /** The next word would start a statement inside a body (after `;`, BEGIN, THEN, ELSE, DO, …). */
  readonly atStart: boolean;
  /** Just after a `label:`; LOOP, WHILE and REPEAT may follow. */
  readonly afterLabel: boolean;
  /** Just after END; a following IF/LOOP/WHILE/REPEAT/CASE belongs to it. */
  readonly afterEnd: boolean;
  readonly previous: string | undefined;
}

export const INITIAL_BLOCK_STATE: BlockState = {
  first: undefined,
  routine: false,
  depth: 0,
  atStart: false,
  afterLabel: false,
  afterEnd: false,
  previous: undefined,
};

const ROUTINE_KINDS = new Set(['procedure', 'function', 'trigger', 'event']);
const END_SUFFIXES = new Set(['if', 'loop', 'while', 'repeat', 'case']);
const BODY_STARTERS = new Set(['then', 'else', 'do']);

/** True while inside a block, where a semicolon does not end the statement. */
export function insideBlock(state: BlockState): boolean {
  return state.depth > 0;
}

function nextWord(source: string, from: number, mysqlSyntax: boolean): string {
  const start = skipSpaceAndComments(source, from, mysqlSyntax);
  return source.slice(start, wordEnd(source, start)).toLowerCase();
}

/** Statement IF, not `IF NOT EXISTS`, `IF EXISTS` or the IF(a, b, c) function. */
function opensIf(state: BlockState, source: string, end: number, mysqlSyntax: boolean): boolean {
  if (!state.atStart) return false;
  const following = nextWord(source, end, mysqlSyntax);
  return following !== 'not' && following !== 'exists' && !startsArgumentList(source, end, mysqlSyntax);
}

/** LOOP, WHILE and REPEAT open a block at the start of a statement or after a label, but not the REPEAT(s, n) function. */
function opensLoop(state: BlockState, word: string, source: string, end: number, mysqlSyntax: boolean): boolean {
  if (!state.atStart && !state.afterLabel) return false;
  return word !== 'repeat' || !startsArgumentList(source, end, mysqlSyntax);
}

function routineWord(state: BlockState, word: string, source: string, end: number, mysqlSyntax: boolean): BlockState {
  const base = { ...state, atStart: false, afterLabel: false, afterEnd: false, previous: word };
  switch (word) {
    case 'begin':
      return { ...base, depth: state.depth + 1, atStart: true };
    case 'case':
      return { ...base, depth: state.depth + 1 };
    case 'end':
      return { ...base, depth: Math.max(0, state.depth - 1), afterEnd: true };
    case 'if':
      return opensIf(state, source, end, mysqlSyntax) ? { ...base, depth: state.depth + 1 } : base;
    case 'loop':
    case 'while':
    case 'repeat':
      return opensLoop(state, word, source, end, mysqlSyntax)
        ? { ...base, depth: state.depth + 1, atStart: word !== 'while' }
        : base;
    default:
      return { ...base, atStart: BODY_STARTERS.has(word) || (word === 'row' && state.previous === 'each') };
  }
}

/**
 * Feeds one keyword-like word (starting with a letter or `_`, not qualified by `.` or `@`) that
 * ends at `end` in `source`.
 */
export function onWord(state: BlockState, rawWord: string, source: string, end: number, mysqlSyntax: boolean): BlockState {
  const word = rawWord.toLowerCase();
  if (state.first === undefined) {
    return { ...state, first: word, previous: word };
  }
  if (state.afterEnd && END_SUFFIXES.has(word)) {
    return { ...state, afterEnd: false, atStart: false, afterLabel: false, previous: word };
  }
  const routine = state.routine || (state.first === 'create' && state.depth === 0 && ROUTINE_KINDS.has(word));
  if (!routine) {
    return { ...state, previous: word };
  }
  return routineWord({ ...state, routine }, word, source, end, mysqlSyntax);
}

/** Feeds any other non-blank code character. */
export function onSymbol(state: BlockState, ch: string, next: string | undefined): BlockState {
  if (ch === ';') {
    return { ...state, atStart: true, afterLabel: false, afterEnd: false };
  }
  const label = ch === ':' && next !== '=' && next !== ':';
  return { ...state, atStart: false, afterLabel: label, afterEnd: false };
}
