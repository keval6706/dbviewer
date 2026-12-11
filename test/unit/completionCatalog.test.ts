import { describe, expect, it } from 'vitest';
import { CompletionCatalog, defaultSchemaFor } from '../../src/completion/catalog';
import type { SchemaCache } from '../../src/completion/schemaCache';
import { parseScope } from '../../src/completion/sqlScope';

const fakeCache = {
  tables: async (_c: string, _d: string | undefined, schema: string) =>
    schema === 'public' ? [{ schema: 'public', name: 'orders', kind: 'table' }, { schema: 'public', name: 'Mixed', kind: 'table' }] : [],
  columns: async (_c: string, _d: string | undefined, _s: string, table: string) =>
    table === 'orders' ? [{ name: 'id' }, { name: 'customer_id' }] : [],
  foreignKeys: async (_c: string, _d: string | undefined, _s: string, table: string) =>
    table === 'orders' ? [{ name: 'fk_c', columns: ['customer_id'], refSchema: 'public', refTable: 'customers', refColumns: ['id'] }] : [],
  referencingKeys: async (_c: string, _d: string | undefined, _s: string, table: string) =>
    table === 'orders' ? [{ id: 'x', name: 'fk_i', schema: 'public', table: 'items', columns: ['order_id'], refColumns: ['id'] }] : [],
} as unknown as SchemaCache;

const catalog = new CompletionCatalog(fakeCache, { connectionId: 'c', database: undefined, dialect: 'postgres', defaultSchema: 'public' });
const refs = (sql: string) => parseScope(sql, 'postgres').refs;

describe('CompletionCatalog', () => {
  it('resolves bare names ignoring case and quoted names exactly', async () => {
    const [bare, quoted, missing] = refs('select * from ORDERS, "mixed", nothing');
    expect(await catalog.resolve(bare)).toEqual({ schema: 'public', name: 'orders' });
    expect(await catalog.resolve(quoted)).toEqual({ schema: 'public', name: 'mixed' });
    expect(await catalog.resolve(missing)).toEqual({ schema: 'public', name: 'nothing' });
  });

  it('skips derived tables and CTEs', async () => {
    const [derived] = refs('select * from (select 1) d');
    expect(await catalog.resolve(derived)).toBeNull();
    expect(await catalog.columnNames(derived)).toEqual([]);
  });

  it('lists columns and foreign keys in both directions', async () => {
    const [orders] = refs('select * from orders o');
    expect(await catalog.columnNames(orders)).toEqual(['id', 'customer_id']);
    expect((await catalog.edges([orders], false)).map((e) => `${e.childTable}->${e.parentTable}`)).toEqual(['orders->customers']);
    expect((await catalog.edges([orders, orders], true)).map((e) => `${e.childTable}->${e.parentTable}`)).toEqual([
      'orders->customers',
      'items->orders',
    ]);
  });

  it('knows the default schema per dialect', () => {
    expect(defaultSchemaFor('postgres', 'db')).toBe('public');
    expect(defaultSchemaFor('mysql', 'shop')).toBe('shop');
    expect(defaultSchemaFor('sqlite', '')).toBe('main');
  });
});
