import { describe, expect, it } from 'vitest';
import {
  buildReferenceCount,
  referencingRowsQuery,
  validateKeyValues,
} from '../../src/features/relationships/referenceQueries';
import { groupReferencingRows, referencingKeyId, referencingKeysQuery } from '../../src/features/relationships/referencingKeys';
import type { ReferencingKey } from '../../src/shared/protocol';

const key: ReferencingKey = {
  id: referencingKeyId('public', 'order_items', 'fk_items'),
  name: 'fk_items',
  schema: 'public',
  table: 'order_items',
  columns: ['order_id', 'line'],
  refColumns: ['id', 'line_no'],
};

describe('groupReferencingRows', () => {
  it('groups columns per key in order', () => {
    const keys = groupReferencingRows(
      [
        { name: 'fk_a', schema: 's', table: 'a', column: 'x1', refColumn: 'id1' },
        { name: 'fk_a', schema: 's', table: 'a', column: 'x2', refColumn: 'id2' },
        { name: 'fk_a', schema: 's', table: 'b', column: 'y', refColumn: 'id1' },
      ],
      [],
    );
    expect(keys.map((k) => [k.table, k.columns, k.refColumns])).toEqual([
      ['a', ['x1', 'x2'], ['id1', 'id2']],
      ['b', ['y'], ['id1']],
    ]);
    expect(new Set(keys.map((k) => k.id)).size).toBe(2);
  });

  it('fills implicit references from the parent key and drops unresolvable ones', () => {
    const rows = [
      { name: 'fk_c_0', schema: 'main', table: 'c', column: 'p', refColumn: null },
      { name: 'fk_d_0', schema: 'main', table: 'd', column: 'p1', refColumn: null },
      { name: 'fk_d_0', schema: 'main', table: 'd', column: 'p2', refColumn: null },
    ];
    const keys = groupReferencingRows(rows, ['id']);
    expect(keys.map((k) => k.table)).toEqual(['c']);
    expect(keys[0].refColumns).toEqual(['id']);
  });
});

describe('referencingKeysQuery', () => {
  it('passes the table as parameters', () => {
    expect(referencingKeysQuery('postgres', { schema: 'public', name: 't' }).params).toEqual(['public', 't']);
    expect(referencingKeysQuery('mysql', { schema: 'db', name: 't' }).sql).toContain('REFERENCED_TABLE_NAME = ?');
    expect(referencingKeysQuery('sqlite', { schema: 'main', name: 't' }).params).toEqual(['t']);
  });
});

describe('validateKeyValues', () => {
  it('accepts primitives of the right count', () => {
    expect(validateKeyValues(key, [1, 'a'])).toEqual([1, 'a']);
    expect(validateKeyValues(key, [null, true])).toEqual([null, true]);
  });

  it('rejects wrong shapes', () => {
    expect(() => validateKeyValues(key, [1])).toThrow();
    expect(() => validateKeyValues(key, 'x')).toThrow();
    expect(() => validateKeyValues(key, [{}, 1])).toThrow();
    expect(() => validateKeyValues(key, [Number.POSITIVE_INFINITY, 1])).toThrow();
    expect(() => validateKeyValues(key, ['x'.repeat(10_001), 1])).toThrow();
  });
});

describe('buildReferenceCount', () => {
  it('builds a parameterized count per dialect', () => {
    expect(buildReferenceCount('postgres', key, [5, 2])).toEqual({
      sql: 'SELECT COUNT(*) FROM "public"."order_items" WHERE "order_id" = $1 AND "line" = $2',
      params: [5, 2],
    });
    expect(buildReferenceCount('mysql', key, [5, 2])?.sql).toBe('SELECT COUNT(*) FROM `public`.`order_items` WHERE `order_id` = ? AND `line` = ?');
  });

  it('returns null when a key value is NULL', () => {
    expect(buildReferenceCount('sqlite', key, [null, 2])).toBeNull();
  });
});

describe('referencingRowsQuery', () => {
  it('filters the child columns by equality', () => {
    expect(referencingRowsQuery(key, [5, 'x'])).toEqual({
      filters: [
        { column: 'order_id', op: 'eq', value: '5' },
        { column: 'line', op: 'eq', value: 'x' },
      ],
      search: '',
      where: '',
    });
  });
});
