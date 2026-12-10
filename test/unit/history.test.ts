import { describe, expect, it } from 'vitest';
import { QueryHistory, SavedQueries, validateQueryName, type StateStore } from '../../src/query/history';
import type { QueryResult } from '../../src/shared/types';

function memory(): StateStore {
  const data = new Map<string, unknown>();
  return {
    get: <T,>(key: string, fallback: T) => (data.has(key) ? (data.get(key) as T) : fallback),
    update: async (key, value) => {
      data.set(key, value);
    },
  };
}

const rows = (n: number): QueryResult => ({ sql: '', columns: ['a'], rows: Array.from({ length: n }, () => [1]), affectedRows: null, truncated: false, durationMs: 12.4 });

describe('QueryHistory', () => {
  it('records newest first with outcome details, and moves repeats to the top', async () => {
    let clock = 1000;
    const history = new QueryHistory(memory(), () => ({ enabled: true, maxEntries: 10 }), () => clock++);
    await history.record({ sql: 'select 1', connectionId: 'c', result: rows(1) });
    await history.record({ sql: 'update t set a = 1', connectionId: 'c', result: { ...rows(0), columns: [], affectedRows: 3 } });
    await history.record({ sql: 'select broken', connectionId: 'c', error: 'syntax error' });
    await history.record({ sql: 'select 1', connectionId: 'c', database: 'other', result: rows(2) });
    await history.record({ sql: 'select 1', connectionId: 'c', result: rows(5) });

    const list = history.list();
    expect(list.map((e) => e.sql)).toEqual(['select 1', 'select 1', 'select broken', 'update t set a = 1']);
    expect(list[0]).toMatchObject({ rows: 5, durationMs: 12 });
    expect(list[1]).toMatchObject({ database: 'other' });
    expect(list[2]).toMatchObject({ error: 'syntax error' });
    expect(list[3]).toMatchObject({ affected: 3 });
  });

  it('keeps at most maxEntries, can be turned off, and searches', async () => {
    let enabled = true;
    const history = new QueryHistory(memory(), () => ({ enabled, maxEntries: 2 }));
    for (const sql of ['select 1', 'select 2', 'SELECT name FROM users']) {
      await history.record({ sql, connectionId: 'c' });
    }
    expect(history.list()).toHaveLength(2);
    expect(history.search('users').map((e) => e.sql)).toEqual(['SELECT name FROM users']);
    enabled = false;
    await history.record({ sql: 'select 9', connectionId: 'c' });
    expect(history.list()).toHaveLength(2);
    await history.remove(history.list()[0].id);
    expect(history.list()).toHaveLength(1);
    await history.clear();
    expect(history.list()).toEqual([]);
  });
});

describe('SavedQueries', () => {
  it('adds, renames and removes named queries, sorted by name', async () => {
    const saved = new SavedQueries(memory());
    const b = await saved.add({ name: ' Busy users ', sql: 'select * from users', connectionId: 'c' });
    await saved.add({ name: 'Active orders', sql: 'select * from orders' });
    expect(saved.list().map((q) => q.name)).toEqual(['Active orders', 'Busy users']);
    await saved.rename(b.id, 'Zebra');
    expect(saved.list().map((q) => q.name)).toEqual(['Active orders', 'Zebra']);
    await saved.remove(b.id);
    expect(saved.list()).toHaveLength(1);
  });

  it('rejects empty names and SQL', async () => {
    const saved = new SavedQueries(memory());
    await expect(saved.add({ name: '', sql: 'select 1' })).rejects.toThrow(/name/);
    await expect(saved.add({ name: 'x', sql: '  ' })).rejects.toThrow(/no SQL/);
    expect(validateQueryName('x'.repeat(81))).toMatch(/at most/);
  });
});
