import { describe, expect, it, vi } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { parseDdlTarget } from '../../src/features/ddl/target';
import { CatalogCache, loadCatalog } from '../../src/features/quickOpen/cache';
import { parseEntryRef } from '../../src/features/quickOpen/entryRef';
import {
  entryDescription,
  entryNode,
  fuzzyMatches,
  schemaEntries,
  searchEntries,
  toPickItem,
  type CatalogEntry,
  type EntryScope,
} from '../../src/features/quickOpen/model';

const pg: EntryScope = { connectionId: 'pg1', connectionName: 'Prod PG', database: 'shop' };
const lite: EntryScope = { connectionId: 'lite', connectionName: 'Local' };

const entries = schemaEntries(
  pg,
  'public',
  [
    { schema: 'public', name: 'orders', kind: 'table' },
    { schema: 'public', name: 'order_lines', kind: 'table' },
    { schema: 'public', name: 'active_orders', kind: 'view' },
    { schema: 'public', name: 'sales_mv', kind: 'materializedView' },
  ],
  {
    routines: [{ name: 'order_total', kind: 'function', signature: '(id integer)', returns: 'numeric' }],
    sequences: ['orders_id_seq'],
    types: [{ name: 'mood', kind: 'enum', details: ['ok'] }],
  },
);
const byName = (name: string): CatalogEntry => entries.find((e) => e.name === name)!;

describe('catalog entries', () => {
  it('list relations, functions and sequences, but not types', () => {
    expect(entries.map((e) => [e.kind, e.name])).toEqual([
      ['table', 'orders'],
      ['table', 'order_lines'],
      ['view', 'active_orders'],
      ['materializedView', 'sales_mv'],
      ['routine', 'order_total'],
      ['sequence', 'orders_id_seq'],
    ]);
  });

  it('describe where an entry lives: connection · database · schema', () => {
    expect(entryDescription(byName('orders'))).toBe('Prod PG · shop · public');
    const sqlite: CatalogEntry = { scope: lite, kind: 'table', schema: 'main', name: 'people' };
    expect(entryDescription(sqlite)).toBe('Local');
    const mysql: CatalogEntry = { scope: { connectionId: 'my', connectionName: 'My' }, kind: 'table', schema: 'app', name: 'users' };
    expect(entryDescription(mysql)).toBe('My · app');
  });

  it('become picker items with kind icons', () => {
    expect(toPickItem(byName('orders'))).toMatchObject({ label: '$(table) orders', description: 'table · Prod PG · shop · public' });
    expect(toPickItem(byName('active_orders')).label).toBe('$(eye) active_orders');
    expect(toPickItem(byName('sales_mv')).description).toBe('materialized view · Prod PG · shop · public');
    expect(toPickItem(byName('order_total')).label).toBe('$(symbol-method) order_total(id integer)');
    expect(toPickItem(byName('orders_id_seq')).label).toBe('$(symbol-number) orders_id_seq');
  });

  it('open as the same tree nodes the explorer uses', () => {
    expect(entryNode(byName('active_orders'))).toEqual({
      type: 'table',
      scope: { connectionId: 'pg1', database: 'shop' },
      table: { schema: 'public', name: 'active_orders' },
      kind: 'view',
    });
    const routine = parseDdlTarget(entryNode(byName('order_total')));
    expect(routine).toMatchObject({ kind: 'object', object: 'routine', schema: 'public', name: 'order_total', signature: '(id integer)' });
    expect(parseDdlTarget(entryNode(byName('orders_id_seq')))).toMatchObject({ kind: 'object', object: 'sequence' });
  });
});

describe('searching', () => {
  it('matches subsequences, ignoring case and spaces', () => {
    expect(fuzzyMatches('ordln', 'order_lines')).toBe(true);
    expect(fuzzyMatches('ORD LN', 'order_lines')).toBe(true);
    expect(fuzzyMatches('lno', 'order_lines')).toBe(false);
  });

  it('ranks exact, prefix, substring, then fuzzy matches, and limits the result', () => {
    expect(searchEntries(entries, 'orders', 10).map((e) => e.name)).toEqual(['orders', 'orders_id_seq', 'active_orders', 'order_lines']);
    expect(searchEntries(entries, 'olines', 10).map((e) => e.name)).toEqual(['order_lines']);
    expect(searchEntries(entries, 'public.smv', 10).map((e) => e.name)).toEqual(['sales_mv']);
    expect(searchEntries(entries, '', 2)).toHaveLength(2);
    expect(searchEntries(entries, 'zzz', 10)).toEqual([]);
  });
});

describe('definition URIs', () => {
  it('round-trip an entry and reject malformed input', () => {
    expect(parseEntryRef(JSON.stringify({ connectionId: 'pg1', database: 'shop', kind: 'routine', schema: 'public', name: 'f', signature: '()', routineKind: 'procedure' }))).toEqual({
      connectionId: 'pg1', database: 'shop', kind: 'routine', schema: 'public', name: 'f', signature: '()', routineKind: 'procedure',
    });
    expect(parseEntryRef('not json')).toBeUndefined();
    expect(parseEntryRef('null')).toBeUndefined();
    expect(parseEntryRef(JSON.stringify({ connectionId: 'x', kind: 'type', schema: 's', name: 'n' }))).toBeUndefined();
    expect(parseEntryRef(JSON.stringify({ connectionId: '', kind: 'table', schema: 's', name: 'n' }))).toBeUndefined();
    expect(parseEntryRef(JSON.stringify({ connectionId: 'x', kind: 'table', schema: 's', name: 'n', routineKind: 'evil' }))).toEqual({
      connectionId: 'x', kind: 'table', schema: 's', name: 'n',
    });
  });
});

describe('catalog cache', () => {
  it('reads every schema once and serves later requests from memory', async () => {
    const adapter = {
      listSchemas: vi.fn(async () => ['a', 'b']),
      listTables: vi.fn(async (schema: string) => [{ schema, name: `t_${schema}`, kind: 'table' as const }]),
      listSchemaObjects: vi.fn(async () => ({ routines: [], sequences: ['s'], types: [] })),
    } as unknown as DatabaseAdapter;
    const loader = vi.fn((id: string) => loadCatalog(adapter, { connectionId: id, connectionName: id }));
    const cache = new CatalogCache(loader);
    const first = await cache.get('c1');
    expect(first.map((e) => `${e.schema}.${e.name}`)).toEqual(['a.t_a', 'a.s', 'b.t_b', 'b.s']);
    await cache.get('c1');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.has('c1')).toBe(true);

    cache.invalidate('c1');
    expect(cache.has('c1')).toBe(false);
    await cache.get('c1');
    await cache.get('c2');
    expect(loader).toHaveBeenCalledTimes(3);
    cache.invalidate();
    expect(cache.has('c1') || cache.has('c2')).toBe(false);
  });

  it('forgets a failed load so the next request retries', async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([]);
    const cache = new CatalogCache(loader);
    await expect(cache.get('c')).rejects.toThrow('down');
    expect(cache.has('c')).toBe(false);
    await expect(cache.get('c')).resolves.toEqual([]);
  });
});
