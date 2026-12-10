/**
 * Turns query result rows into chart data. Pure (no DOM, no React), so it is unit-tested
 * from test/unit/charts.test.ts.
 */
import type { CellValue } from '../../../src/shared/types';

export type ChartKind = 'bar' | 'line' | 'area' | 'pie' | 'scatter';
export type Aggregate = 'sum' | 'avg' | 'count';

/** Charts draw at most this many rows; more makes them unreadable and slow. */
export const CHART_ROW_LIMIT = 1000;
/** A pie with more slices than this folds the smallest into "Other". */
export const PIE_SLICE_LIMIT = 20;

export const CHART_COLORS = ['blue.6', 'teal.6', 'orange.6', 'grape.6', 'red.6', 'cyan.6', 'lime.6', 'pink.6', 'indigo.6', 'yellow.6'] as const;

export interface ChartSpec {
  readonly kind: ChartKind;
  /** Column index of the X axis (category, or number for scatter). */
  readonly x: number;
  /** Column indexes plotted as series. */
  readonly ys: readonly number[];
  readonly aggregate: Aggregate;
}

export interface ChartSeriesInfo {
  /** Safe data key ("y0", "y1", …): column names may hold dots, which recharts reads as paths. */
  readonly key: string;
  readonly label: string;
  readonly color: string;
}

export interface ChartData {
  /** One entry per X value: { x, y0, y1, … }. */
  readonly points: readonly Record<string, string | number>[];
  readonly series: readonly ChartSeriesInfo[];
  /** Rows used (at most CHART_ROW_LIMIT) and rows in the result. */
  readonly usedRows: number;
  readonly totalRows: number;
  /** True when some X value appeared on more than one row, so values were aggregated. */
  readonly aggregated: boolean;
}

export interface ScatterSeries {
  readonly name: string;
  readonly color: string;
  readonly data: readonly { readonly x: number; readonly y: number }[];
}

export interface PieSlice {
  readonly name: string;
  readonly value: number;
  readonly color: string;
}

/** A number from a numeric cell or numeric text ("12.5", " 3 "); null for anything else. */
export function toNumber(value: CellValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && /^[\s+-]*[\d.]/.test(value)) {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Which columns are numeric: at least one non-null value, and every non-null value a number.
 * Only the rows that would be charted are looked at.
 */
export function numericColumns(columnCount: number, rows: readonly (readonly CellValue[])[]): boolean[] {
  const sample = rows.slice(0, CHART_ROW_LIMIT);
  return Array.from({ length: columnCount }, (_, col) => {
    const values = sample.map((row) => row[col] ?? null).filter((v) => v !== null);
    return values.length > 0 && values.every((v) => toNumber(v) !== null);
  });
}

/** A sensible first chart: a text column (or the first column) against the first numeric columns. */
export function defaultSpec(numeric: readonly boolean[]): ChartSpec | null {
  const firstText = numeric.findIndex((n) => !n);
  const x = firstText >= 0 ? firstText : 0;
  const ys = numeric.map((n, i) => (n && i !== x ? i : -1)).filter((i) => i >= 0).slice(0, 3);
  return ys.length ? { kind: 'bar', x, ys, aggregate: 'sum' } : null;
}

export function xLabel(value: CellValue): string {
  return value === null ? '(null)' : String(value);
}

interface Group {
  readonly label: string;
  readonly sums: number[];
  readonly counts: number[];
  rows: number;
}

function finish(group: Group, aggregate: Aggregate, keys: readonly string[]): Record<string, string | number> {
  const point: Record<string, string | number> = { x: group.label };
  keys.forEach((key, i) => {
    const count = group.counts[i];
    point[key] = aggregate === 'count' ? count : aggregate === 'avg' ? (count ? group.sums[i] / count : 0) : group.sums[i];
  });
  return point;
}

/** Groups rows by X (in order of first appearance) and aggregates each Y column. */
export function shapeChartData(columns: readonly string[], rows: readonly (readonly CellValue[])[], spec: ChartSpec): ChartData {
  const used = rows.slice(0, CHART_ROW_LIMIT);
  const keys = spec.ys.map((_, i) => `y${i}`);
  const groups = new Map<string, Group>();
  for (const row of used) {
    const label = xLabel(row[spec.x] ?? null);
    let group = groups.get(label);
    if (!group) {
      group = { label, sums: keys.map(() => 0), counts: keys.map(() => 0), rows: 0 };
      groups.set(label, group);
    }
    group.rows += 1;
    spec.ys.forEach((col, i) => {
      const n = toNumber(row[col] ?? null);
      if (n !== null) {
        group.sums[i] += n;
        group.counts[i] += 1;
      }
    });
  }
  return {
    points: [...groups.values()].map((g) => finish(g, spec.aggregate, keys)),
    series: spec.ys.map((col, i) => ({ key: keys[i], label: columns[col] ?? `Column ${col + 1}`, color: CHART_COLORS[i % CHART_COLORS.length] })),
    usedRows: used.length,
    totalRows: rows.length,
    aggregated: [...groups.values()].some((g) => g.rows > 1),
  };
}

/** Scatter points per Y column; rows whose X or Y is not a number are left out. */
export function scatterSeries(columns: readonly string[], rows: readonly (readonly CellValue[])[], spec: ChartSpec): ScatterSeries[] {
  const used = rows.slice(0, CHART_ROW_LIMIT);
  return spec.ys.map((col, i) => ({
    name: columns[col] ?? `Column ${col + 1}`,
    color: CHART_COLORS[i % CHART_COLORS.length],
    data: used.flatMap((row) => {
      const x = toNumber(row[spec.x] ?? null);
      const y = toNumber(row[col] ?? null);
      return x === null || y === null ? [] : [{ x, y }];
    }),
  }));
}

/**
 * Pie slices from the first series. Negative and zero values cannot be drawn as slices and are
 * dropped; past PIE_SLICE_LIMIT the smallest are summed into "Other".
 */
export function pieSlices(data: ChartData): { readonly slices: PieSlice[]; readonly dropped: number } {
  const key = data.series[0]?.key;
  if (!key) return { slices: [], dropped: 0 };
  const all = data.points.map((p) => ({ name: String(p.x), value: Number(p[key]) || 0 }));
  const positive = all.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const kept = positive.slice(0, PIE_SLICE_LIMIT - 1);
  const rest = positive.slice(PIE_SLICE_LIMIT - 1);
  const withOther = rest.length > 1 ? [...kept, { name: 'Other', value: rest.reduce((s, r) => s + r.value, 0) }] : positive;
  return {
    slices: withOther.map((s, i) => ({ ...s, color: CHART_COLORS[i % CHART_COLORS.length] })),
    dropped: all.length - positive.length,
  };
}

/**
 * Switches chart type. Scatter needs a numeric X: if the current X is not numeric, the first
 * numeric column becomes X (taken out of the Y columns).
 */
export function withKind(spec: ChartSpec, kind: ChartKind, numeric: readonly boolean[]): ChartSpec {
  if (kind !== 'scatter' || numeric[spec.x]) return { ...spec, kind };
  const x = numeric.findIndex((n) => n);
  if (x < 0) return { ...spec, kind };
  const ys = spec.ys.filter((y) => y !== x);
  const fallback = numeric.findIndex((n, i) => n && i !== x);
  return { ...spec, kind, x, ys: ys.length || fallback < 0 ? ys : [fallback] };
}
