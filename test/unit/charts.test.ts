import { describe, expect, it } from 'vitest';
import {
  CHART_ROW_LIMIT,
  defaultSpec,
  numericColumns,
  PIE_SLICE_LIMIT,
  pieSlices,
  scatterSeries,
  shapeChartData,
  toNumber,
  type ChartSpec,
  withKind,
} from '../../webview-ui/features/charts/chartData';
import { rerunAvailability } from '../../src/features/plan/rerunCheck';
import type { QueryResult } from '../../src/shared/types';

const columns = ['city', 'sales', 'note', 'qty'];
const rows = [
  ['Pune', 10, 'a', '2'],
  ['Delhi', 5, 'b', '3'],
  ['Pune', 20, null, '4'],
  [null, '7.5', 'c', null],
];
const spec = (over: Partial<ChartSpec> = {}): ChartSpec => ({ kind: 'bar', x: 0, ys: [1, 3], aggregate: 'sum', ...over });

describe('numeric detection', () => {
  it('reads numbers and numeric text', () => {
    expect(toNumber(3)).toBe(3);
    expect(toNumber(' 4.5 ')).toBe(4.5);
    expect(toNumber('-2')).toBe(-2);
    expect(toNumber('12abc')).toBeNull();
    expect(toNumber('')).toBeNull();
    expect(toNumber('Infinity')).toBeNull();
    expect(toNumber(true)).toBeNull();
    expect(toNumber(null)).toBeNull();
  });

  it('marks columns whose non-null values are all numbers', () => {
    expect(numericColumns(4, rows)).toEqual([false, true, false, true]);
    expect(numericColumns(1, [[null], [null]])).toEqual([false]);
  });

  it('picks a text X and numeric Ys by default', () => {
    expect(defaultSpec([false, true, false, true])).toEqual({ kind: 'bar', x: 0, ys: [1, 3], aggregate: 'sum' });
    expect(defaultSpec([true, true])).toEqual({ kind: 'bar', x: 0, ys: [1], aggregate: 'sum' });
    expect(defaultSpec([false, false])).toBeNull();
  });
});

describe('shaping chart data', () => {
  it('groups repeated X values and sums', () => {
    const data = shapeChartData(columns, rows, spec());
    expect(data.points).toEqual([
      { x: 'Pune', y0: 30, y1: 6 },
      { x: 'Delhi', y0: 5, y1: 3 },
      { x: '(null)', y0: 7.5, y1: 0 },
    ]);
    expect(data.series.map((s) => [s.key, s.label])).toEqual([['y0', 'sales'], ['y1', 'qty']]);
    expect(data.aggregated).toBe(true);
    expect(data.usedRows).toBe(4);
  });

  it('averages and counts non-null values', () => {
    expect(shapeChartData(columns, rows, spec({ aggregate: 'avg' })).points[0]).toEqual({ x: 'Pune', y0: 15, y1: 3 });
    expect(shapeChartData(columns, rows, spec({ aggregate: 'count' })).points[2]).toEqual({ x: '(null)', y0: 1, y1: 0 });
  });

  it('limits rows', () => {
    const many = Array.from({ length: CHART_ROW_LIMIT + 5 }, (_, i) => [i, i]);
    const data = shapeChartData(['a', 'b'], many, spec({ ys: [1] }));
    expect(data.usedRows).toBe(CHART_ROW_LIMIT);
    expect(data.totalRows).toBe(CHART_ROW_LIMIT + 5);
    expect(data.points).toHaveLength(CHART_ROW_LIMIT);
    expect(data.aggregated).toBe(false);
  });

  it('builds scatter points from numeric pairs only', () => {
    expect(scatterSeries(columns, rows, spec({ kind: 'scatter', x: 1, ys: [3] }))).toEqual([
      { name: 'qty', color: 'blue.6', data: [{ x: 10, y: 2 }, { x: 5, y: 3 }, { x: 20, y: 4 }] },
    ]);
  });

  it('moves X to a numeric column for scatter', () => {
    expect(withKind(spec(), 'scatter', [false, true, false, true])).toEqual({ kind: 'scatter', x: 1, ys: [3], aggregate: 'sum' });
    expect(withKind(spec({ ys: [1] }), 'scatter', [false, true, false, true])).toEqual({ kind: 'scatter', x: 1, ys: [3], aggregate: 'sum' });
    expect(withKind(spec(), 'line', [false, true, false, true])).toEqual({ ...spec(), kind: 'line' });
  });

  it('builds pie slices, dropping non-positive values and folding the tail', () => {
    const data = shapeChartData(['k', 'v'], [['a', 3], ['b', 0], ['c', -1], ['d', 5]], spec({ ys: [1] }));
    expect(pieSlices(data)).toEqual({ slices: [{ name: 'd', value: 5, color: 'blue.6' }, { name: 'a', value: 3, color: 'teal.6' }], dropped: 2 });
    const wide = shapeChartData(['k', 'v'], Array.from({ length: 30 }, (_, i) => [`k${i}`, i + 1]), spec({ ys: [1] }));
    const { slices } = pieSlices(wide);
    expect(slices).toHaveLength(PIE_SLICE_LIMIT);
    expect(slices[PIE_SLICE_LIMIT - 1]).toMatchObject({ name: 'Other', value: (1 + 11) * 11 / 2 });
  });
});

describe('auto-refresh availability', () => {
  const r = (sql: string): QueryResult => ({ sql, columns: ['a'], rows: [], affectedRows: null, truncated: false, durationMs: 1 });

  it('needs a rerun callback, a successful run and read-only SQL', () => {
    expect(rerunAvailability(false, [r('SELECT 1')], null).available).toBe(false);
    expect(rerunAvailability(true, [], null).available).toBe(false);
    expect(rerunAvailability(true, [r('SELECT 1')], 'boom').available).toBe(false);
    expect(rerunAvailability(true, [r('SELECT 1'), r('UPDATE t SET a = 1')], null)).toMatchObject({ available: false, reason: expect.stringContaining('changed data') });
    expect(rerunAvailability(true, [r('SELECT 1'), r('SHOW TABLES')], null)).toEqual({ available: true, reason: null });
  });

  it('treats MySQL executable comments as code', () => {
    expect(rerunAvailability(true, [r('SELECT 1 /*! ; DELETE FROM t */')], null).available).toBe(false);
  });
});
