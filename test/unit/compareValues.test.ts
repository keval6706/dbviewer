import { describe, expect, it } from 'vitest';
import {
  canonicalDecimal,
  combineKinds,
  compareCanonical,
  compareCodePoints,
  compareKeys,
  kindOfType,
  normalizeValue,
  valuesEqual,
} from '../../src/features/compare/values';

describe('kindOfType', () => {
  it.each([
    ['integer', 'numeric'],
    ['bigint', 'numeric'],
    ['int unsigned', 'numeric'],
    ['tinyint(1)', 'numeric'],
    ['numeric(10,2)', 'numeric'],
    ['double precision', 'numeric'],
    ['REAL', 'numeric'],
    ['boolean', 'boolean'],
    ['bool', 'boolean'],
    ['timestamp with time zone', 'temporal'],
    ['datetime(3)', 'temporal'],
    ['date', 'temporal'],
    ['character varying(20)', 'text'],
    ['uuid', 'text'],
    ['jsonb', 'text'],
    ['', 'text'],
    ['interval', 'text'],
  ])('%s is %s', (type, kind) => {
    expect(kindOfType(type)).toBe(kind);
  });

  it('combines kinds of differing column types', () => {
    expect(combineKinds('numeric', 'numeric')).toBe('numeric');
    expect(combineKinds('boolean', 'numeric')).toBe('numeric');
    expect(combineKinds('temporal', 'text')).toBe('temporal');
    expect(combineKinds('numeric', 'text')).toBe('text');
  });
});

describe('canonicalDecimal', () => {
  it.each([
    ['1', '1'],
    ['001', '1'],
    ['1.50', '1.5'],
    ['1.000', '1'],
    ['-0', '0'],
    ['-0.00', '0'],
    ['+3', '3'],
    ['.5', '0.5'],
    ['5.', '5'],
    ['1e3', '1000'],
    ['1.5E-3', '0.0015'],
    ['-12.340e1', '-123.4'],
    ['123456789012345678901234567890', '123456789012345678901234567890'],
    [' 42 ', '42'],
  ])('%s becomes %s', (input, output) => {
    expect(canonicalDecimal(input)).toBe(output);
  });

  it.each(['', 'abc', 'NaN', 'Infinity', '1.2.3', '.', '1e', '1e999'])('rejects %j', (input) => {
    expect(canonicalDecimal(input)).toBeNull();
  });

  it('orders canonical decimals exactly', () => {
    const sorted = ['10', '-2', '2', '0.5', '-0.5', '0', '100000000000000000001', '100000000000000000000', '-10.25', '-10.3'];
    sorted.sort(compareCanonical);
    expect(sorted).toEqual(['-10.3', '-10.25', '-2', '-0.5', '0', '0.5', '2', '10', '100000000000000000000', '100000000000000000001']);
  });
});

describe('compareCodePoints', () => {
  it('orders by code point, not locale', () => {
    const sorted = ['b', 'B', 'a', 'A', 'é', 'z', 'aa', ''];
    sorted.sort(compareCodePoints);
    expect(sorted).toEqual(['', 'A', 'B', 'a', 'aa', 'b', 'z', 'é']);
  });

  it('puts characters above U+FFFF after U+E000–U+FFFF, like UTF-8 bytes', () => {
    // '！' (fullwidth !) is U+FF01; '😀' is U+1F600, stored as surrogates D83D DE00.
    expect(compareCodePoints('！', '😀')).toBe(-1);
    expect(compareCodePoints('😀', '！')).toBe(1);
    expect(Buffer.compare(Buffer.from('！'), Buffer.from('😀'))).toBe(-1);
  });
});

describe('compareKeys', () => {
  it('compares numeric keys by value whatever their JS type', () => {
    expect(compareKeys([2], ['10'], ['numeric'])).toBe(-1);
    expect(compareKeys(['9007199254740993'], ['9007199254740992'], ['numeric'])).toBe(1);
    expect(compareKeys([1.5], ['1.50'], ['numeric'])).toBe(0);
  });

  it('compares composite keys column by column', () => {
    const kinds = ['text', 'numeric'] as const;
    expect(compareKeys(['a', 2], ['a', 10], kinds)).toBe(-1);
    expect(compareKeys(['b', 1], ['a', 10], kinds)).toBe(1);
    expect(compareKeys(['a', 3], ['a', '3'], kinds)).toBe(0);
  });

  it('rejects a non-number in a numeric key', () => {
    expect(() => compareKeys(['x'], [1], ['numeric'])).toThrow(/not a number/);
  });
});

describe('normalizeValue', () => {
  it('keeps NULL distinct from every value', () => {
    expect(normalizeValue(null, 'text')).toBeNull();
    expect(valuesEqual(null, null, 'text')).toBe(true);
    expect(valuesEqual(null, '', 'text')).toBe(false);
    expect(valuesEqual(null, 'NULL', 'text')).toBe(false);
    expect(valuesEqual(0, null, 'numeric')).toBe(false);
  });

  it('treats numeric text and numbers alike for numeric columns', () => {
    expect(valuesEqual('1.50', 1.5, 'numeric')).toBe(true);
    expect(valuesEqual('10', 10, 'numeric')).toBe(true);
    expect(valuesEqual('10', '10.01', 'numeric')).toBe(false);
    expect(valuesEqual(true, 1, 'numeric')).toBe(true);
    expect(valuesEqual('NaN', 'NaN', 'numeric')).toBe(true);
  });

  it('compares text columns by their exact text', () => {
    expect(valuesEqual('1.50', '1.5', 'text')).toBe(false);
    expect(valuesEqual(1, '1', 'text')).toBe(true);
    expect(valuesEqual('a', 'A', 'text')).toBe(false);
    expect(valuesEqual('a ', 'a', 'text')).toBe(false);
  });

  it('normalizes booleans', () => {
    expect(valuesEqual(true, 1, 'boolean')).toBe(true);
    expect(valuesEqual('t', true, 'boolean')).toBe(true);
    expect(valuesEqual(false, '0', 'boolean')).toBe(true);
    expect(valuesEqual(true, false, 'boolean')).toBe(false);
  });

  it('normalizes date-time spellings', () => {
    expect(valuesEqual('2024-01-02T03:04:05.000Z', '2024-01-02 03:04:05+00', 'temporal')).toBe(true);
    expect(valuesEqual('2024-01-02 03:04:05.500', '2024-01-02 03:04:05.5', 'temporal')).toBe(true);
    expect(valuesEqual('2024-01-02 03:04:05', '2024-01-02 03:04:06', 'temporal')).toBe(false);
    expect(valuesEqual('2024-01-02', '2024-01-02', 'temporal')).toBe(true);
  });
});
