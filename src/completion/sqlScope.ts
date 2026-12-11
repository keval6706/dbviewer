import type { Dialect } from '../shared/types';
import { ENDS_FROM, INTO_AFTER, NOT_ALIAS, NOT_UPDATE_AFTER, QUERY_START, TABLE_PREFIX } from './sqlKeywords';
import { tokenize, type Token } from './sqlLexer';

/**
 * A small SQL context parser for editor features: which tables a statement reads, under which aliases, and which
 * parenthesised query each belongs to. It is tolerant of unfinished text and never throws.
 */

export type RefKind = 'table' | 'cte' | 'derived';
/** The syntax that introduced a reference. */
export type RefVia = 'from' | 'join' | 'comma' | 'update' | 'into';

export interface ScopedRef {
  readonly schema: string | null;
  /** Table name, unquoted. Empty for derived tables (subqueries, table functions). */
  readonly table: string;
  readonly alias: string | null;
  /** Spellings as written in the SQL, quotes included, for building new SQL text. */
  readonly schemaRaw: string | null;
  readonly tableRaw: string;
  readonly aliasRaw: string | null;
  readonly kind: RefKind;
  readonly via: RefVia;
  /** Id of the group (parenthesised query, or 0 for the statement) the reference belongs to. */
  readonly group: number;
  readonly start: number;
  readonly end: number;
}

export interface Group {
  readonly id: number;
  /** Offset just inside the opening parenthesis (0 for the statement). */
  readonly start: number;
  /** Offset of the closing parenthesis, or the text length when unclosed. */
  readonly end: number;
  readonly parent: number | null;
}

export interface SqlScope {
  readonly tokens: readonly Token[];
  readonly refs: readonly ScopedRef[];
  readonly ctes: readonly string[];
  readonly groups: readonly Group[];
}

/** Index of the matching close parenthesis for every open one (-1 when unclosed). */
export function matchParens(tokens: readonly Token[]): number[] {
  const matches = tokens.map(() => -1);
  const stack: number[] = [];
  tokens.forEach((t, i) => {
    if (t.text === '(') stack.push(i);
    if (t.text === ')' && stack.length > 0) {
      const open = stack.pop() as number;
      matches[open] = i;
      matches[i] = open;
    }
  });
  return matches;
}

const lower = (t: Token | undefined): string => (t && t.kind === 'word' ? t.value.toLowerCase() : '');

/** A name token: quoted, or a bare word that is not syntax. */
function isName(t: Token | undefined, stop: ReadonlySet<string> = NOT_ALIAS): boolean {
  return !!t && (t.kind === 'quoted' || (t.kind === 'word' && !stop.has(t.value.toLowerCase())));
}

/** CTE names declared by every WITH clause in the statement. */
function findCtes(tokens: readonly Token[], matches: readonly number[]): string[] {
  const names: string[] = [];
  tokens.forEach((t, i) => {
    if (lower(t) !== 'with') return;
    let j = lower(tokens[i + 1]) === 'recursive' ? i + 2 : i + 1;
    while (isName(tokens[j])) {
      names.push(tokens[j].value);
      j += 1;
      if (tokens[j]?.text === '(' && matches[j] > 0) j = matches[j] + 1;
      if (lower(tokens[j]) !== 'as') return;
      j += 1;
      if (lower(tokens[j]) === 'not') j += 1;
      if (lower(tokens[j]) === 'materialized') j += 1;
      if (tokens[j]?.text !== '(' || matches[j] < 0) return;
      j = matches[j] + 1;
      if (tokens[j]?.text !== ',') return;
      j += 1;
    }
  });
  return names;
}

interface Alias {
  readonly token: Token | null;
  /** Index of the first token after the alias. */
  readonly next: number;
}

/** Reads `[AS] alias` at `j`. */
function readAlias(tokens: readonly Token[], j: number): Alias {
  if (lower(tokens[j]) === 'as' && isName(tokens[j + 1], new Set())) return { token: tokens[j + 1], next: j + 2 };
  if (isName(tokens[j])) return { token: tokens[j], next: j + 1 };
  return { token: null, next: j };
}

interface GroupState {
  readonly id: number;
  readonly isQuery: boolean;
  fromMode: boolean;
  expect: RefVia | null;
}

interface PendingDerived {
  readonly closeIndex: number;
  readonly group: number;
  readonly via: RefVia;
  readonly start: number;
}

/** Parses the statement's table references, CTE names and query groups. */
export function parseScope(sql: string, dialect: Dialect): SqlScope {
  const tokens = tokenize(sql, dialect);
  const matches = matchParens(tokens);
  const ctes = findCtes(tokens, matches);
  const cteSet = new Set(ctes.map((c) => c.toLowerCase()));
  const groups: Group[] = [{ id: 0, start: 0, end: sql.length, parent: null }];
  const refs: ScopedRef[] = [];
  const pending: PendingDerived[] = [];
  const stack: GroupState[] = [{ id: 0, isQuery: true, fromMode: false, expect: null }];

  const addRef = (fields: Omit<ScopedRef, 'kind' | 'group'> & { kind?: RefKind }, group: number): void => {
    const kind = fields.kind ?? (fields.schema === null && cteSet.has(fields.table.toLowerCase()) ? 'cte' : 'table');
    refs.push({ ...fields, kind, group });
  };

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const state = stack[stack.length - 1];
    const word = lower(tok);

    if (tok.text === '(') {
      const derived = state.isQuery && state.expect !== null && state.expect !== 'into';
      if (derived && matches[i] > 0) pending.push({ closeIndex: matches[i], group: state.id, via: state.expect as RefVia, start: tok.start });
      const id = groups.length;
      const end = matches[i] > 0 ? tokens[matches[i]].start : sql.length;
      groups.push({ id, start: tok.end, end, parent: state.id });
      stack.push({ id, isQuery: derived || QUERY_START.has(lower(tokens[i + 1])), fromMode: false, expect: null });
      state.expect = null;
      i += 1;
      continue;
    }
    if (tok.text === ')') {
      if (stack.length > 1) stack.pop();
      const derived = pending.find((p) => p.closeIndex === i);
      i += 1;
      if (derived) {
        const alias = readAlias(tokens, i);
        i = alias.next;
        if (tokens[i]?.text === '(' && matches[i] > 0) i = matches[i] + 1;
        addRef(
          { schema: null, table: '', alias: alias.token?.value ?? null, schemaRaw: null, tableRaw: '', aliasRaw: alias.token?.text ?? null, kind: 'derived', via: derived.via, start: derived.start, end: alias.token?.end ?? tok.end },
          derived.group,
        );
      }
      continue;
    }
    if (!state.isQuery) {
      i += 1;
      continue;
    }
    if (state.expect !== null && TABLE_PREFIX.has(word)) {
      i += 1;
      continue;
    }
    if (state.expect !== null && (tok.kind === 'quoted' || (tok.kind === 'word' && !ENDS_FROM.has(word) && !NOT_ALIAS.has(word)))) {
      i = readTableRef(tokens, matches, i, state, addRef);
      continue;
    }
    applyKeyword(tokens, i, state);
    i += 1;
  }
  return { tokens, refs, ctes, groups };
}

/** Updates FROM/JOIN tracking for the token at `i`. */
function applyKeyword(tokens: readonly Token[], i: number, state: GroupState): void {
  const tok = tokens[i];
  const word = lower(tok);
  const prev = lower(tokens[i - 1]);
  if (word === 'from') {
    // `IS [NOT] DISTINCT FROM x` compares values; it does not name a table.
    if (prev === 'distinct' && ['is', 'not'].includes(lower(tokens[i - 2]))) return;
    state.fromMode = true;
    state.expect = 'from';
  } else if (word === 'join' || word === 'straight_join') {
    state.fromMode = true;
    state.expect = 'join';
  } else if (word === 'update' && !NOT_UPDATE_AFTER.has(prev)) {
    state.fromMode = true;
    state.expect = 'update';
  } else if (word === 'into' && INTO_AFTER.has(prev)) {
    state.fromMode = false;
    state.expect = 'into';
  } else if (ENDS_FROM.has(word)) {
    state.fromMode = false;
    state.expect = null;
  } else if (tok.text === ',' && state.fromMode) {
    state.expect = 'comma';
  } else if (word === 'on' || word === 'using') {
    state.expect = null;
  }
}

type AddRef = (fields: Omit<ScopedRef, 'kind' | 'group'> & { kind?: RefKind }, group: number) => void;

/** Reads `[schema.]name [(args)] [[AS] alias]` at `i`; returns the index after it. */
function readTableRef(tokens: readonly Token[], matches: readonly number[], i: number, state: GroupState, addRef: AddRef): number {
  const parts: Token[] = [tokens[i]];
  let j = i + 1;
  while (tokens[j]?.text === '.' && isName(tokens[j + 1], new Set())) {
    parts.push(tokens[j + 1]);
    j += 2;
  }
  const via = state.expect as RefVia;
  state.expect = null;
  const isFunction = via !== 'into' && tokens[j]?.text === '(' && matches[j] > 0;
  if (isFunction) j = matches[j] + 1;
  const alias = readAlias(tokens, j);
  const table = parts[parts.length - 1];
  const schema = parts.length > 1 ? parts[parts.length - 2] : null;
  const base = { alias: alias.token?.value ?? null, aliasRaw: alias.token?.text ?? null, via, start: tokens[i].start, end: (alias.token ?? tokens[j - 1]).end };
  if (isFunction) {
    addRef({ ...base, schema: null, table: '', schemaRaw: null, tableRaw: '', kind: 'derived' }, state.id);
  } else {
    addRef({ ...base, schema: schema?.value ?? null, table: table.value, schemaRaw: schema?.text ?? null, tableRaw: table.text }, state.id);
  }
  return alias.next;
}

/** Groups containing `offset`, innermost first. */
export function groupChain(scope: SqlScope, offset: number): Group[] {
  return scope.groups.filter((g) => g.start <= offset && offset <= g.end).sort((a, b) => b.start - a.start);
}

/** References visible at `offset`: its own query's first, then enclosing queries' (for correlated subqueries). */
export function visibleRefs(scope: SqlScope, offset: number): ScopedRef[] {
  return groupChain(scope, offset).flatMap((g) => scope.refs.filter((r) => r.group === g.id));
}

/** References of the innermost query around `offset` that has any. */
export function ownRefs(scope: SqlScope, offset: number): ScopedRef[] {
  for (const group of groupChain(scope, offset)) {
    const own = scope.refs.filter((r) => r.group === group.id);
    if (own.length > 0) return own;
  }
  return [];
}

/** Finds a reference by alias, or by table name when it has no alias. Case-insensitive. */
export function refByQualifier(refs: readonly ScopedRef[], qualifier: string): ScopedRef | undefined {
  const q = qualifier.toLowerCase();
  return refs.find((r) => r.alias?.toLowerCase() === q) ?? refs.find((r) => r.alias === null && r.table.toLowerCase() === q);
}
