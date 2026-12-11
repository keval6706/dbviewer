import { describe, expect, it } from 'vitest';
import { expandStar } from '../../src/completion/starExpansion';
import { parseScope } from '../../src/completion/sqlScope';
import type { Dialect } from '../../src/shared/types';

const refs = (sql: string, dialect: Dialect = 'postgres') => parseScope(sql, dialect).refs;

describe('expandStar', () => {
  it('lists bare columns for one table without alias', () => {
    const [t] = refs('select * from orders');
    expect(expandStar('postgres', [{ ref: t, columns: ['id', 'total'] }], null)).toBe('id, total');
  });

  it('qualifies with the alias when one is used', () => {
    const [o] = refs('select * from orders o');
    expect(expandStar('postgres', [{ ref: o, columns: ['id', 'total'] }], null)).toBe('o.id, o.total');
  });

  it('qualifies with table names when several tables have no alias', () => {
    const [a, b] = refs('select * from a, b');
    expect(expandStar('postgres', [{ ref: a, columns: ['id'] }, { ref: b, columns: ['id'] }], null)).toBe('a.id, b.id');
  });

  it('expands only the qualified table for t.*', () => {
    const [o, c] = refs('select * from orders o join customers c on true');
    expect(expandStar('postgres', [{ ref: o, columns: ['id'] }, { ref: c, columns: ['name'] }], c)).toBe('c.name');
  });

  it('quotes column names only when needed, per dialect', () => {
    const [t] = refs('select * from t');
    const columns = ['id', 'Order Date', 'select', 'Mixed'];
    expect(expandStar('postgres', [{ ref: t, columns }], null)).toBe('id, "Order Date", "select", "Mixed"');
    expect(expandStar('mysql', [{ ref: t, columns }], null)).toBe('id, `Order Date`, `select`, Mixed');
  });

  it('keeps the alias as written, quotes included', () => {
    const [t] = refs('select * from t "My T"');
    expect(expandStar('postgres', [{ ref: t, columns: ['id'] }], null)).toBe('"My T".id');
  });

  it('returns null when any table has no known columns', () => {
    const [t] = refs('select * from t');
    expect(expandStar('postgres', [{ ref: t, columns: [] }], null)).toBeNull();
    expect(expandStar('postgres', [], null)).toBeNull();
  });
});
