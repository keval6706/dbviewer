import { describe, expect, it } from 'vitest';
import { joinConditions, joinTableSuggestions, makeAlias, type FkEdge } from '../../src/completion/joinConditions';
import { parseScope } from '../../src/completion/sqlScope';

const refs = (sql: string) => parseScope(sql, 'postgres').refs;

const ORDERS_CUSTOMER: FkEdge = {
  name: 'orders_customer_fk',
  childSchema: 'public', childTable: 'orders', columns: ['customer_id'],
  parentSchema: 'public', parentTable: 'customers', refColumns: ['id'],
};
const ITEMS_ORDER: FkEdge = {
  name: 'items_order_fk',
  childSchema: 'public', childTable: 'order_items', columns: ['order_id', 'shop_id'],
  parentSchema: 'public', parentTable: 'orders', refColumns: ['id', 'shop_id'],
};

describe('joinConditions', () => {
  it('builds a condition from the joined table to one already in the query', () => {
    const [o, c] = refs('select * from orders o join customers c on');
    expect(joinConditions('postgres', c, [o], [ORDERS_CUSTOMER], 'public').map((j) => j.text)).toEqual(['c.id = o.customer_id']);
  });

  it('works the other way round (joined table is the child)', () => {
    const [c, o] = refs('select * from customers c join orders o on');
    expect(joinConditions('postgres', o, [c], [ORDERS_CUSTOMER], 'public').map((j) => j.text)).toEqual(['o.customer_id = c.id']);
  });

  it('joins multi-column keys with AND and uses table names without aliases', () => {
    const [o, i] = refs('select * from orders join order_items on');
    expect(joinConditions('postgres', i, [o], [ITEMS_ORDER], 'public').map((j) => j.text)).toEqual([
      'order_items.order_id = orders.id AND order_items.shop_id = orders.shop_id',
    ]);
  });

  it('matches schemas, defaulting to the connection schema', () => {
    const [o, c] = refs('select * from sales.orders o join customers c on');
    expect(joinConditions('postgres', c, [o], [ORDERS_CUSTOMER], 'public')).toEqual([]);
    const [o2, c2] = refs('select * from public.orders o join "Customers" c on');
    expect(joinConditions('postgres', c2, [o2], [ORDERS_CUSTOMER], 'public')).toEqual([]);
    const [o3, c3] = refs('select * from public.orders o join CUSTOMERS c on');
    expect(joinConditions('postgres', c3, [o3], [ORDERS_CUSTOMER], 'public')).toHaveLength(1);
  });

  it('quotes column names when needed', () => {
    const edge: FkEdge = { ...ORDERS_CUSTOMER, columns: ['Customer Id'] };
    const [o, c] = refs('select * from orders o join customers c on');
    expect(joinConditions('postgres', c, [o], [edge], 'public')[0].text).toBe('c.id = o."Customer Id"');
  });

  it('skips derived tables and CTEs', () => {
    const [d, c] = refs('select * from (select 1) o join customers c on');
    expect(joinConditions('postgres', c, [d], [ORDERS_CUSTOMER], 'public')).toEqual([]);
  });
});

describe('joinTableSuggestions', () => {
  it('suggests parents and children of tables in the query with alias and condition', () => {
    const existing = refs('select * from orders o join');
    const suggestions = joinTableSuggestions('postgres', existing, [ORDERS_CUSTOMER, ITEMS_ORDER], 'public');
    expect(suggestions.map((s) => s.insertText)).toEqual([
      'customers c ON c.id = o.customer_id',
      'order_items oi ON oi.order_id = o.id AND oi.shop_id = o.shop_id',
    ]);
    expect(suggestions[0]).toMatchObject({ table: 'customers', alias: 'c' });
  });

  it('qualifies tables outside the default schema and avoids taken aliases', () => {
    const edge: FkEdge = { ...ORDERS_CUSTOMER, parentSchema: 'crm', parentTable: 'contacts' };
    const existing = refs('select * from orders c join');
    expect(joinTableSuggestions('postgres', existing, [edge], 'public').map((s) => s.insertText)).toEqual([
      'crm.contacts c2 ON c2.id = c.customer_id',
    ]);
  });
});

describe('makeAlias', () => {
  it('uses initials of the words in the name', () => {
    expect(makeAlias('orders', new Set())).toBe('o');
    expect(makeAlias('order_items', new Set())).toBe('oi');
    expect(makeAlias('OrderItems', new Set())).toBe('oi');
    expect(makeAlias('Order Items', new Set())).toBe('oi');
  });

  it('avoids taken names and keywords', () => {
    expect(makeAlias('orders', new Set(['o']))).toBe('o2');
    expect(makeAlias('orders', new Set(['o', 'o2']))).toBe('o3');
    expect(makeAlias('order_number', new Set())).toBe('on2');
    expect(makeAlias('42', new Set())).toBe('t');
  });
});
