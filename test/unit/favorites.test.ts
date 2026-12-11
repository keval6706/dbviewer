import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT_PER_CONNECTION,
  addFavorite,
  clearRecent,
  favoritesFor,
  forConnections,
  isFavorite,
  parseFavorites,
  parseRecent,
  recentFor,
  recordRecent,
  removeFavorite,
  type RecentTable,
  type TableShortcut,
} from '../../src/features/favorites/model';

const t = (table: string, extra: Partial<TableShortcut> = {}): TableShortcut => ({
  connectionId: 'c1', schema: 'public', table, kind: 'table', ...extra,
});

describe('favorite tables', () => {
  it('adds without duplicates and without mutating the list', () => {
    const empty: readonly TableShortcut[] = [];
    const one = addFavorite(empty, t('people'));
    expect(one).toHaveLength(1);
    expect(empty).toHaveLength(0);
    expect(addFavorite(one, t('people', { kind: 'view' }))).toBe(one);
  });

  it('tells databases apart for PostgreSQL connections', () => {
    const list = addFavorite([t('people', { database: 'a' })], t('people', { database: 'b' }));
    expect(list).toHaveLength(2);
    expect(isFavorite(list, t('people', { database: 'a' }))).toBe(true);
    expect(isFavorite(list, t('people'))).toBe(false);
  });

  it('removes by identity', () => {
    const list = [t('a'), t('b')];
    expect(removeFavorite(list, t('a')).map((f) => f.table)).toEqual(['b']);
    expect(list).toHaveLength(2);
  });

  it('lists one connection sorted by database, schema and table', () => {
    const list = [t('b'), t('a', { schema: 'z' }), t('c', { connectionId: 'c2' }), t('a')];
    expect(favoritesFor(list, 'c1').map((f) => `${f.schema}.${f.table}`)).toEqual(['public.a', 'public.b', 'z.a']);
  });

  it('validates stored entries and drops broken ones', () => {
    const raw = [t('ok'), { connectionId: 'c1', table: 'no schema' }, null, 'x', t('ok'), { ...t('k'), kind: 'weird', extra: 1 }];
    const parsed = parseFavorites(raw);
    expect(parsed.map((f) => f.table)).toEqual(['ok', 'k']);
    expect(parsed[1]).toEqual({ connectionId: 'c1', schema: 'public', table: 'k', kind: 'table' });
    expect(parseFavorites({})).toEqual([]);
  });

  it('drops entries of removed connections', () => {
    const list = [t('a'), t('b', { connectionId: 'gone' })];
    expect(forConnections(list, new Set(['c1'])).map((f) => f.table)).toEqual(['a']);
    expect(forConnections(list, new Set(['c1', 'gone']))).toBe(list);
  });
});

describe('recent tables', () => {
  it('moves a reopened table to the front', () => {
    let list: readonly RecentTable[] = [];
    list = recordRecent(list, t('a'), 1);
    list = recordRecent(list, t('b'), 2);
    list = recordRecent(list, t('a'), 3);
    expect(recentFor(list, 'c1').map((r) => [r.table, r.openedAt])).toEqual([['a', 3], ['b', 2]]);
  });

  it(`keeps the newest ${MAX_RECENT_PER_CONNECTION} per connection`, () => {
    let list: readonly RecentTable[] = [];
    for (let i = 0; i < 15; i++) list = recordRecent(list, t(`t${i}`), i);
    list = recordRecent(list, t('other', { connectionId: 'c2' }), 100);
    expect(recentFor(list, 'c1')).toHaveLength(MAX_RECENT_PER_CONNECTION);
    expect(recentFor(list, 'c1')[0].table).toBe('t14');
    expect(recentFor(list, 'c2')).toHaveLength(1);
  });

  it('clears one connection or all', () => {
    const list = recordRecent(recordRecent([], t('a'), 1), t('b', { connectionId: 'c2' }), 2);
    expect(clearRecent(list, 'c1').map((r) => r.table)).toEqual(['b']);
    expect(clearRecent(list)).toEqual([]);
  });

  it('parses stored entries newest first and skips ones without a time', () => {
    const parsed = parseRecent([{ ...t('old'), openedAt: 1 }, { ...t('new'), openedAt: 5 }, t('no time'), { ...t('new'), openedAt: 2 }]);
    expect(parsed.map((r) => r.table)).toEqual(['new', 'old']);
  });
});
