/** Pure list operations for favorite and recently opened tables. Lists are never mutated. */
import type { TableKind } from '../../adapters/types';

/** A table remembered by the explorer: enough to open it again. */
export interface TableShortcut {
  readonly connectionId: string;
  /** PostgreSQL database; absent means the connection's default (MySQL and SQLite never set it). */
  readonly database?: string;
  readonly schema: string;
  readonly table: string;
  readonly kind: TableKind;
}

export interface RecentTable extends TableShortcut {
  /** When it was last opened, in milliseconds since the epoch. */
  readonly openedAt: number;
}

/** Recent tables kept per connection. */
export const MAX_RECENT_PER_CONNECTION = 10;
/** Upper bound on stored favorites, so a corrupt or runaway list cannot grow without limit. */
export const MAX_FAVORITES = 500;

const KINDS: readonly TableKind[] = ['table', 'view', 'materializedView', 'foreignTable'];
const TEXT_MAX = 1024;

const text = (value: unknown, allowEmpty = false): value is string =>
  typeof value === 'string' && value.length <= TEXT_MAX && (allowEmpty || value.length > 0);

/** Identifies a table regardless of its kind. */
export function shortcutKey(s: Pick<TableShortcut, 'connectionId' | 'database' | 'schema' | 'table'>): string {
  return JSON.stringify([s.connectionId, s.database ?? '', s.schema, s.table]);
}

/** A clean copy of a stored entry, or undefined when it does not describe a table. */
export function toShortcut(raw: unknown): TableShortcut | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (!text(r.connectionId) || !text(r.schema, true) || !text(r.table)) return undefined;
  if (r.database !== undefined && !text(r.database)) return undefined;
  const kind = KINDS.includes(r.kind as TableKind) ? (r.kind as TableKind) : 'table';
  const base = { connectionId: r.connectionId, schema: r.schema, table: r.table, kind };
  return typeof r.database === 'string' ? { ...base, database: r.database } : base;
}

function unique<T extends TableShortcut>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const key = shortcutKey(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Favorites read from storage: invalid entries and duplicates dropped. */
export function parseFavorites(raw: unknown): TableShortcut[] {
  if (!Array.isArray(raw)) return [];
  return unique(raw.flatMap((entry) => toShortcut(entry) ?? [])).slice(0, MAX_FAVORITES);
}

/** Recent tables read from storage: invalid entries and duplicates dropped, newest first. */
export function parseRecent(raw: unknown): RecentTable[] {
  if (!Array.isArray(raw)) return [];
  const entries = raw.flatMap((entry): RecentTable[] => {
    const shortcut = toShortcut(entry);
    const openedAt = (entry as { openedAt?: unknown } | null)?.openedAt;
    return shortcut && typeof openedAt === 'number' && Number.isFinite(openedAt) ? [{ ...shortcut, openedAt }] : [];
  });
  return capPerConnection(unique([...entries].sort((a, b) => b.openedAt - a.openedAt)));
}

export function isFavorite(list: readonly TableShortcut[], s: TableShortcut): boolean {
  const key = shortcutKey(s);
  return list.some((f) => shortcutKey(f) === key);
}

/** The list with `s` added at the end; unchanged (same contents) when it is already there. */
export function addFavorite(list: readonly TableShortcut[], s: TableShortcut): readonly TableShortcut[] {
  if (isFavorite(list, s) || list.length >= MAX_FAVORITES) return list;
  const clean = toShortcut(s);
  return clean ? [...list, clean] : list;
}

/** The list without `s` (matched by connection, database, schema and table). */
export function removeFavorite<T extends TableShortcut>(list: readonly T[], s: TableShortcut): readonly T[] {
  const key = shortcutKey(s);
  return list.filter((f) => shortcutKey(f) !== key);
}

const byName = (a: TableShortcut, b: TableShortcut): number =>
  (a.database ?? '').localeCompare(b.database ?? '') || a.schema.localeCompare(b.schema) || a.table.localeCompare(b.table, undefined, { numeric: true });

/** Favorites of one connection, sorted by database, schema and table name. */
export function favoritesFor(list: readonly TableShortcut[], connectionId: string): TableShortcut[] {
  return list.filter((f) => f.connectionId === connectionId).sort(byName);
}

function capPerConnection(list: readonly RecentTable[]): RecentTable[] {
  const counts = new Map<string, number>();
  return list.filter((r) => {
    const n = (counts.get(r.connectionId) ?? 0) + 1;
    counts.set(r.connectionId, n);
    return n <= MAX_RECENT_PER_CONNECTION;
  });
}

/** The list with `s` moved (or added) to the front, keeping the newest entries of each connection. */
export function recordRecent(list: readonly RecentTable[], s: TableShortcut, openedAt: number): readonly RecentTable[] {
  const clean = toShortcut(s);
  if (!clean) return list;
  return capPerConnection([{ ...clean, openedAt }, ...removeFavorite(list, clean)]);
}

/** Recent tables of one connection, newest first. */
export function recentFor(list: readonly RecentTable[], connectionId: string): RecentTable[] {
  return list.filter((r) => r.connectionId === connectionId);
}

/** Forgets the recent tables of one connection, or of all connections. */
export function clearRecent(list: readonly RecentTable[], connectionId?: string): readonly RecentTable[] {
  return connectionId === undefined ? [] : list.filter((r) => r.connectionId !== connectionId);
}

/** Entries whose connection still exists. */
export function forConnections<T extends TableShortcut>(list: readonly T[], connectionIds: ReadonlySet<string>): readonly T[] {
  return list.every((s) => connectionIds.has(s.connectionId)) ? list : list.filter((s) => connectionIds.has(s.connectionId));
}
