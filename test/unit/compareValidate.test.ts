import { describe, expect, it } from 'vitest';
import * as check from '../../src/features/compare/validate';

describe('compare message validation', () => {
  it('accepts a well-formed selection', () => {
    expect(check.selection({ connectionId: 'c1', database: '', schema: 'public', table: 't' }, 'source')).toEqual({
      connectionId: 'c1',
      database: null,
      schema: 'public',
      table: 't',
    });
  });

  it.each([
    null,
    'x',
    [],
    { connectionId: 1, schema: 's', table: 't' },
    { connectionId: 'c', schema: '', table: 't' },
    { connectionId: 'c', schema: 's', table: 'a\0b' },
    { connectionId: 'c', schema: 's', table: 'x'.repeat(600) },
    { connectionId: 'c', database: 5, schema: 's', table: 't' },
  ])('rejects %j', (value) => {
    expect(() => check.selection(value, 'source')).toThrow();
  });

  it('checks sides, levels, ids and column lists', () => {
    expect(check.side('target')).toBe('target');
    expect(() => check.side('other')).toThrow();
    expect(check.level('tables')).toBe('tables');
    expect(() => check.level('columns')).toThrow();
    expect(check.requestId(7)).toBe(7);
    expect(check.requestId('7')).toBe(0);
    expect(check.columnList(['a', 'b'], 'column')).toEqual(['a', 'b']);
    expect(() => check.columnList('a', 'column')).toThrow();
    expect(() => check.columnList([1], 'column')).toThrow();
    expect(() => check.columnList(Array.from({ length: 3000 }, () => 'a'), 'column')).toThrow();
  });
});
