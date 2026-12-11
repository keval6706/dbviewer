import { describe, expect, it } from 'vitest';
import { columnValueKinds, kindOfType, shortTypeName } from '../../webview-ui/grid/valueKinds';

describe('kindOfType', () => {
  it('classifies database types', () => {
    expect(kindOfType('integer')).toBe('number');
    expect(kindOfType('bigint')).toBe('number');
    expect(kindOfType('numeric(10,2)')).toBe('number');
    expect(kindOfType('double precision')).toBe('number');
    expect(kindOfType('boolean')).toBe('boolean');
    expect(kindOfType('tinyint(1)')).toBe('boolean');
    expect(kindOfType('timestamp with time zone')).toBe('date');
    expect(kindOfType('date')).toBe('date');
    expect(kindOfType('time without time zone')).toBe('date');
    expect(kindOfType('jsonb')).toBe('text');
    expect(kindOfType('character varying(20)')).toBe('text');
    expect(kindOfType('uuid')).toBe('text');
    expect(kindOfType('')).toBe('text');
  });
});

describe('columnValueKinds', () => {
  it('uses the column types when known', () => {
    expect(columnValueKinds(['bigint', 'text'], [['12', '3']])).toEqual(['number', 'text']);
  });

  it('infers numbers and booleans from the values otherwise, ignoring NULLs', () => {
    const rows = [
      [1, true, 'a', null, 1],
      [null, false, 'b', null, 'x'],
    ];
    expect(columnValueKinds(undefined, rows)).toEqual(['number', 'boolean', 'text', 'text', 'text']);
  });

  it('falls back to values for columns without a type', () => {
    expect(columnValueKinds(['text', undefined], [['1', 2]])).toEqual(['text', 'number']);
  });
});

describe('shortTypeName', () => {
  it('abbreviates long PostgreSQL type names', () => {
    expect(shortTypeName('character varying(255)')).toBe('varchar(255)');
    expect(shortTypeName('timestamp with time zone')).toBe('timestamptz');
    expect(shortTypeName('timestamp(3) without time zone')).toBe('timestamp(3)');
    expect(shortTypeName('time without time zone')).toBe('time');
    expect(shortTypeName('double precision')).toBe('double');
    expect(shortTypeName('character(2)')).toBe('char(2)');
    expect(shortTypeName('int(11) unsigned')).toBe('int(11) unsigned');
    expect(shortTypeName('  integer ')).toBe('integer');
  });
});
