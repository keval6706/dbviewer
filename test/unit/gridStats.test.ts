import { describe, expect, it } from 'vitest';
import { computeStats, parseDecimal } from '../../webview-ui/grid/stats';

describe('parseDecimal', () => {
  it('reads integers, decimals and exponents', () => {
    expect(parseDecimal(12)).toEqual({ digits: 12n, scale: 0 });
    expect(parseDecimal('-0.50')).toEqual({ digits: -50n, scale: 2 });
    expect(parseDecimal('1.5e3')).toEqual({ digits: 1500n, scale: 0 });
    expect(parseDecimal('2E-3')).toEqual({ digits: 2n, scale: 3 });
    expect(parseDecimal('.5')).toEqual({ digits: 5n, scale: 1 });
    expect(parseDecimal(' 7 ')).toEqual({ digits: 7n, scale: 0 });
    expect(parseDecimal(1e-7)).toEqual({ digits: 1n, scale: 7 });
  });

  it('rejects anything that is not a plain number', () => {
    for (const value of ['', 'abc', '1,000', '12px', '0x1F', 'NaN', 'Infinity', '1e99999', true, null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(parseDecimal(value)).toBeNull();
    }
  });
});

describe('computeStats', () => {
  it('sums exactly, including big integers sent as text', () => {
    const stats = computeStats(['9007199254740993', '1', 0.1, 0.2]);
    expect(stats.sum).toBe('9007199254740994.3');
    expect(stats.numeric).toBe(4);
  });

  it('computes average, min and max', () => {
    const stats = computeStats([1, 2, '3.50', -4]);
    expect(stats).toMatchObject({ count: 4, numeric: 4, sum: '2.5', avg: '0.625', min: '-4', max: '3.5' });
  });

  it('rounds long averages to ten decimals', () => {
    expect(computeStats([1, 1, 2]).avg).toBe('1.3333333333');
    expect(computeStats([2, 2, 1]).avg).toBe('1.6666666667');
    expect(computeStats([-2, -2, -1]).avg).toBe('-1.6666666667');
  });

  it('counts NULLs and distinct values separately from numbers', () => {
    const stats = computeStats(['a', 'b', 'a', null, null, 5, true]);
    expect(stats).toMatchObject({ cells: 7, count: 5, nulls: 2, distinct: 4, numeric: 1, sum: '5' });
  });

  it('has no numeric stats without numbers', () => {
    expect(computeStats(['x', null])).toMatchObject({ numeric: 0, sum: null, avg: null, min: null, max: null });
    expect(computeStats([])).toMatchObject({ cells: 0, count: 0, distinct: 0 });
  });

  it('treats booleans as values, not numbers', () => {
    expect(computeStats([true, false]).numeric).toBe(0);
  });
});
