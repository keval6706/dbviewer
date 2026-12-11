/** Catalog entries of the "Go to Table/Object" picker and Workspace Symbols. Pure, unit-tested. */
import type { RoutineInfo, SchemaObjects, TableInfo, TableKind } from '../../adapters/types';

export type EntryKind = TableKind | 'routine' | 'sequence';

/** Where an entry lives: the connection and, for PostgreSQL, the database. */
export interface EntryScope {
  readonly connectionId: string;
  readonly connectionName: string;
  /** PostgreSQL only. */
  readonly database?: string;
}

export interface CatalogEntry {
  readonly scope: EntryScope;
  readonly kind: EntryKind;
  readonly schema: string;
  readonly name: string;
  /** Routines: argument list; with the name it identifies an overload. */
  readonly signature?: string;
  readonly routineKind?: RoutineInfo['kind'];
}

export const ENTRY_ICON: Readonly<Record<EntryKind, string>> = {
  table: 'table',
  view: 'eye',
  materializedView: 'layers',
  foreignTable: 'link-external',
  routine: 'symbol-method',
  sequence: 'symbol-number',
};

const KIND_LABEL: Readonly<Record<EntryKind, string>> = {
  table: 'table',
  view: 'view',
  materializedView: 'materialized view',
  foreignTable: 'foreign table',
  routine: 'function',
  sequence: 'sequence',
};

/** The entries of one schema, in tree order: relations, then functions, then sequences. */
export function schemaEntries(scope: EntryScope, schema: string, tables: readonly TableInfo[], objects: SchemaObjects): CatalogEntry[] {
  const relations = tables.map((t): CatalogEntry => ({ scope, kind: t.kind, schema: t.schema, name: t.name }));
  const routines = objects.routines.map(
    (r): CatalogEntry => ({ scope, kind: 'routine', schema, name: r.name, signature: r.signature, routineKind: r.kind }),
  );
  const sequences = objects.sequences.map((name): CatalogEntry => ({ scope, kind: 'sequence', schema, name }));
  return [...relations, ...routines, ...sequences];
}

export function isRelation(entry: CatalogEntry): entry is CatalogEntry & { readonly kind: TableKind } {
  return entry.kind !== 'routine' && entry.kind !== 'sequence';
}

/** "connection · database · schema"; SQLite's only schema, main, is left out. */
export function entryDescription(entry: CatalogEntry): string {
  const schema = entry.schema === 'main' && entry.scope.database === undefined ? '' : entry.schema;
  return [entry.scope.connectionName, entry.scope.database ?? '', schema].filter(Boolean).join(' · ');
}

export function entryKindLabel(entry: CatalogEntry): string {
  return entry.kind === 'routine' && entry.routineKind && entry.routineKind !== 'function' ? entry.routineKind : KIND_LABEL[entry.kind];
}

export interface EntryPickItem {
  readonly label: string;
  readonly description: string;
  readonly detail?: string;
  readonly entry: CatalogEntry;
}

export function toPickItem(entry: CatalogEntry): EntryPickItem {
  const signature = entry.kind === 'routine' ? (entry.signature ?? '') : '';
  return {
    label: `$(${ENTRY_ICON[entry.kind]}) ${entry.name}${signature}`,
    description: `${entryKindLabel(entry)} · ${entryDescription(entry)}`,
    entry,
  };
}

/** The Connections-tree node the entry stands for, as passed to dataStudio.openTable or dataStudio.showCreateStatement. */
export function entryNode(entry: CatalogEntry): unknown {
  const scope = entry.scope.database === undefined ? { connectionId: entry.scope.connectionId } : { connectionId: entry.scope.connectionId, database: entry.scope.database };
  if (isRelation(entry)) {
    return { type: 'table', scope, table: { schema: entry.schema, name: entry.name }, kind: entry.kind };
  }
  const object = {
    kind: entry.kind,
    scope,
    schema: entry.schema,
    name: entry.name,
    ...(entry.signature !== undefined ? { signature: entry.signature } : {}),
    ...(entry.routineKind !== undefined ? { routineKind: entry.routineKind } : {}),
  };
  return { type: 'leaf', id: `quickOpen:${entry.scope.connectionId}/${entry.schema}/${entry.name}`, label: entry.name, icon: ENTRY_ICON[entry.kind], object };
}

/** Case-insensitive subsequence match, like VS Code's fuzzy filter: "ordln" matches "order_lines". */
export function fuzzyMatches(query: string, text: string): boolean {
  const needle = query.replace(/\s+/g, '').toLowerCase();
  const haystack = text.toLowerCase();
  let position = 0;
  for (const ch of needle) {
    position = haystack.indexOf(ch, position);
    if (position < 0) return false;
    position++;
  }
  return true;
}

/** Entries whose name (or schema.name) matches the query, best first: exact, prefix, substring, then fuzzy. */
export function searchEntries(entries: readonly CatalogEntry[], query: string, limit: number): CatalogEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries.slice(0, limit);
  const rank = (entry: CatalogEntry): number => {
    const name = entry.name.toLowerCase();
    if (name === needle) return 0;
    if (name.startsWith(needle)) return 1;
    if (name.includes(needle)) return 2;
    return fuzzyMatches(needle, name) || fuzzyMatches(needle, `${entry.schema}.${entry.name}`) ? 3 : -1;
  };
  return entries
    .map((entry, index) => ({ entry, index, score: rank(entry) }))
    .filter((r) => r.score >= 0)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((r) => r.entry);
}
