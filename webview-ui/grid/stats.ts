/**
 * Totals for the selected cells (Count, Sum, Avg, Min, Max), shown under the grid.
 *
 * Numbers arrive as JS numbers or, for Postgres numeric/bigint and MySQL DECIMAL, as text.
 * Sums use exact decimal arithmetic on BigInt so large integers and money values don't lose digits.
 */
import type { CellValue } from '../../src/shared/types';

/** value = digits / 10^scale */
export interface Decimal {
  readonly digits: bigint;
  readonly scale: number;
}

export interface SelectionStats {
  /** Selected cells, NULLs included. */
  readonly cells: number;
  /** Non-NULL cells. */
  readonly count: number;
  readonly nulls: number;
  /** Distinct non-NULL values. */
  readonly distinct: number;
  /** Cells holding a number; Sum, Avg, Min and Max are over these. */
  readonly numeric: number;
  readonly sum: string | null;
  readonly avg: string | null;
  readonly min: string | null;
  readonly max: string | null;
}

const NUMBER = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const MAX_EXPONENT = 400;
const AVG_DECIMALS = 10;

export function parseDecimal(value: CellValue): Decimal | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
  } else if (typeof value !== 'string') {
    return null;
  }
  const match = NUMBER.exec(String(value).trim());
  if (!match) return null;
  const [, sign, whole = '', fraction = '', exponentText] = match;
  if (whole === '' && fraction === '') return null;
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (Math.abs(exponent) > MAX_EXPONENT) return null;
  const magnitude = BigInt(`${whole}${fraction}` || '0');
  const scale = fraction.length - exponent;
  const digits = sign === '-' ? -magnitude : magnitude;
  return scale >= 0 ? { digits, scale } : { digits: digits * 10n ** BigInt(-scale), scale: 0 };
}

function rescale(value: Decimal, scale: number): bigint {
  return value.digits * 10n ** BigInt(scale - value.scale);
}

function add(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { digits: rescale(a, scale) + rescale(b, scale), scale };
}

function compare(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale);
  const diff = rescale(a, scale) - rescale(b, scale);
  return diff === 0n ? 0 : diff < 0n ? -1 : 1;
}

/** Plain decimal text without trailing zeros, e.g. 2.5, -4, 0.001. */
export function formatDecimal(value: Decimal): string {
  const negative = value.digits < 0n;
  const text = (negative ? -value.digits : value.digits).toString().padStart(value.scale + 1, '0');
  const whole = text.slice(0, text.length - value.scale);
  const fraction = text.slice(text.length - value.scale).replace(/0+$/, '');
  const body = fraction ? `${whole}.${fraction}` : whole;
  return negative && body !== '0' ? `-${body}` : body;
}

/** total / count, rounded half away from zero. */
function divide(total: Decimal, count: number, decimals: number): Decimal {
  // Work with at least one extra digit, then round it away.
  const workScale = Math.max(total.scale, decimals + 1);
  const quotient = rescale(total, workScale) / BigInt(count);
  const divisor = 10n ** BigInt(workScale - decimals);
  const half = divisor / 2n;
  const rounded = (quotient + (quotient < 0n ? -half : half)) / divisor;
  return { digits: rounded, scale: decimals };
}

export function computeStats(values: Iterable<CellValue>): SelectionStats {
  let cells = 0;
  let nulls = 0;
  let numeric = 0;
  let sum: Decimal = { digits: 0n, scale: 0 };
  let min: Decimal | null = null;
  let max: Decimal | null = null;
  const distinct = new Set<string>();
  for (const value of values) {
    cells++;
    if (value === null) {
      nulls++;
      continue;
    }
    distinct.add(String(value));
    const number = parseDecimal(value);
    if (!number) continue;
    numeric++;
    sum = add(sum, number);
    if (!min || compare(number, min) < 0) min = number;
    if (!max || compare(number, max) > 0) max = number;
  }
  const hasNumbers = numeric > 0;
  return {
    cells,
    count: cells - nulls,
    nulls,
    distinct: distinct.size,
    numeric,
    sum: hasNumbers ? formatDecimal(sum) : null,
    avg: hasNumbers ? formatDecimal(divide(sum, numeric, AVG_DECIMALS)) : null,
    min: min ? formatDecimal(min) : null,
    max: max ? formatDecimal(max) : null,
  };
}
