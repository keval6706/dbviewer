import { describe, expect, it } from 'vitest';
import { appendFilter, cellFilterOptions } from '../../webview-ui/features/tableActions/cellFilter';
import { EMPTY_TABLE_QUERY } from '../../src/shared/protocol';
import type { ColumnInfo } from '../../src/shared/types';

const text: ColumnInfo = { name: 'name', dataType: 'text', nullable: true, isPrimaryKey: false, defaultValue: null };
const json: ColumnInfo = { ...text, name: 'doc', dataType: 'jsonb' };

describe('cellFilterOptions', () => {
  it('offers =, ≠ and IS NOT NULL for one value', () => {
    const options = cellFilterOptions('name', text, ['Ann']);
    expect(options.map((o) => o.filter)).toEqual([
      { column: 'name', op: 'eq', value: 'Ann' },
      { column: 'name', op: 'neq', value: 'Ann' },
      { column: 'name', op: 'notNull', value: '' },
    ]);
    expect(options[0].label).toBe("Filter: name = 'Ann'");
    expect(options[1].label).toBe("Filter: name ≠ 'Ann'");
  });

  it('offers IS NULL and IS NOT NULL for a NULL cell', () => {
    expect(cellFilterOptions('name', text, [null]).map((o) => o.label)).toEqual(['Filter: name IS NULL', 'Filter: name IS NOT NULL']);
  });

  it('shows numbers and booleans without quotes and sends them as text', () => {
    const [eq] = cellFilterOptions('n', undefined, [42]);
    expect(eq.label).toBe('Filter: n = 42');
    expect(eq.filter.value).toBe('42');
    expect(cellFilterOptions('b', undefined, [true])[0].filter.value).toBe('true');
  });

  it('offers IN for several distinct values of one column', () => {
    const options = cellFilterOptions('name', text, ['Ann', 'Bob', 'Ann', null]);
    expect(options).toHaveLength(1);
    expect(options[0].filter).toEqual({ column: 'name', op: 'in', value: 'Ann,Bob' });
    expect(options[0].label).toBe("Filter: name IN ('Ann', 'Bob')");
  });

  it('falls back to = when several cells hold one value', () => {
    expect(cellFilterOptions('name', text, ['Ann', 'Ann'])[0].filter.op).toBe('eq');
  });

  it('skips IN when a value contains a comma (the filter splits on commas)', () => {
    expect(cellFilterOptions('name', text, ['a,b', 'c'])).toEqual([]);
  });

  it('only offers NULL checks for JSON and binary columns', () => {
    expect(cellFilterOptions('doc', json, ['{"a":1}']).map((o) => o.filter.op)).toEqual(['notNull']);
    expect(cellFilterOptions('doc', json, ['{}', '[]'])).toEqual([]);
  });

  it('shortens long values in the label but not in the filter', () => {
    const long = 'x'.repeat(100);
    const [eq] = cellFilterOptions('name', text, [long]);
    expect(eq.label.length).toBeLessThan(60);
    expect(eq.filter.value).toBe(long);
  });
});

describe('appendFilter', () => {
  it('adds the condition to the existing filters without changing them', () => {
    const query = { ...EMPTY_TABLE_QUERY, filters: [{ column: 'a', op: 'eq' as const, value: '1' }], search: 'x' };
    const result = appendFilter(query, { column: 'b', op: 'isNull', value: '' });
    expect(result).toEqual({ query: { ...query, filters: [...query.filters, { column: 'b', op: 'isNull', value: '' }] } });
    expect(query.filters).toHaveLength(1);
  });

  it('does not add the same condition twice', () => {
    const query = { ...EMPTY_TABLE_QUERY, filters: [{ column: 'a', op: 'eq' as const, value: '1' }] };
    expect(appendFilter(query, { column: 'a', op: 'eq', value: '1' })).toEqual({ error: 'This filter is already applied.' });
  });

  it('refuses more than the maximum number of filters', () => {
    const filters = Array.from({ length: 20 }, (_, i) => ({ column: 'a', op: 'eq' as const, value: String(i) }));
    expect(appendFilter({ ...EMPTY_TABLE_QUERY, filters }, { column: 'a', op: 'isNull', value: '' })).toEqual({
      error: 'A table can have at most 20 filters. Remove one first.',
    });
  });
});
