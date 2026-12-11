import { BEFORE_STAR, ENDS_FROM } from './sqlKeywords';
import type { Token } from './sqlLexer';
import { groupChain, refByQualifier, type ScopedRef, type SqlScope } from './sqlScope';

/** What the caret is on, for the smarter completions. All offsets are into the parsed statement text. */

export interface StarTarget {
  /** Span of `*` or `t.*` to replace. */
  readonly start: number;
  readonly end: number;
  /** The qualifier of `t.*` as written, or null for a bare `*`. */
  readonly qualifier: string | null;
  /** Tables to expand: the qualified one, or every table of the star's query. */
  readonly refs: readonly ScopedRef[];
  /** Every table of the star's query (decides whether columns get qualified). */
  readonly queryRefs: readonly ScopedRef[];
}

export interface JoinOnContext {
  readonly joined: ScopedRef;
  readonly others: readonly ScopedRef[];
}

/** `after`: the caret is just past the `*`. `touching`: the caret is on either side of it (code actions). */
export type StarMode = 'after' | 'touching';

const lowerWord = (t: Token | undefined): string => (t && t.kind === 'word' ? t.value.toLowerCase() : '');
const isNameToken = (t: Token | undefined): boolean => !!t && (t.kind === 'word' || t.kind === 'quoted');

/** True when the token at `index` sits in a SELECT list: walks back over balanced parentheses to SELECT. */
function inSelectList(tokens: readonly Token[], index: number): boolean {
  let depth = 0;
  for (let k = index; k >= 0; k -= 1) {
    const t = tokens[k];
    if (t.text === ')') depth += 1;
    else if (t.text === '(') {
      if (depth === 0) return false;
      depth -= 1;
    } else if (depth === 0) {
      const word = lowerWord(t);
      if (word === 'select') return true;
      if (ENDS_FROM.has(word) || word === 'from' || word === 'on' || word === 'join' || word === 'by') return false;
    }
  }
  return false;
}

function starIndex(tokens: readonly Token[], offset: number, mode: StarMode): number {
  return tokens.findIndex((t) => t.text === '*' && (t.end === offset || (mode === 'touching' && t.start === offset)));
}

/** The `*` or `t.*` of a select list next to the caret, with the tables it stands for. */
export function starAt(scope: SqlScope, offset: number, mode: StarMode): StarTarget | null {
  const { tokens } = scope;
  const k = starIndex(tokens, offset, mode);
  if (k < 0) return null;
  const qualified = tokens[k - 1]?.text === '.' && isNameToken(tokens[k - 2]) && tokens[k - 2].end === tokens[k - 1].start;
  const first = qualified ? k - 2 : k;
  const before = tokens[first - 1];
  if (!before || !(before.text === ',' || BEFORE_STAR.has(lowerWord(before)))) return null;
  if (!inSelectList(tokens, first - 1)) return null;
  const [group] = groupChain(scope, tokens[k].start);
  const queryRefs = scope.refs.filter((r) => r.group === group.id);
  const qualifier = qualified ? tokens[k - 2] : null;
  if (qualifier) {
    const ref = refByQualifier(queryRefs, qualifier.value);
    return { start: qualifier.start, end: tokens[k].end, qualifier: qualifier.value, refs: ref ? [ref] : [], queryRefs };
  }
  return { start: tokens[k].start, end: tokens[k].end, qualifier: null, refs: queryRefs, queryRefs };
}

/** Index of the last complete token before the caret, skipping a word being typed at the caret. */
function lastCompleteToken(tokens: readonly Token[], offset: number): number {
  let k = tokens.length - 1;
  while (k >= 0 && tokens[k].start >= offset) k -= 1;
  if (k >= 0 && tokens[k].end === offset && isNameToken(tokens[k])) k -= 1;
  return k;
}

/** After `JOIN table [alias] ON `: the joined table and the query's other tables. */
export function joinOnAt(scope: SqlScope, offset: number): JoinOnContext | null {
  const { tokens } = scope;
  const k = lastCompleteToken(tokens, offset);
  if (k < 1 || lowerWord(tokens[k]) !== 'on') return null;
  const onToken = tokens[k];
  const joined = scope.refs.find((r) => r.end === tokens[k - 1].end && r.end <= onToken.start && r.via === 'join');
  if (!joined) return null;
  const others = scope.refs.filter((r) => r.group === joined.group && r !== joined);
  return { joined, others };
}

/** Right after `JOIN `: the tables already in the query, or null when the caret is not there. */
export function afterJoinKeyword(scope: SqlScope, offset: number): ScopedRef[] | null {
  const { tokens } = scope;
  const k = lastCompleteToken(tokens, offset);
  if (k < 0 || !['join', 'straight_join'].includes(lowerWord(tokens[k]))) return null;
  const [group] = groupChain(scope, tokens[k].start);
  return scope.refs.filter((r) => r.group === group.id && r.end <= tokens[k].start);
}
