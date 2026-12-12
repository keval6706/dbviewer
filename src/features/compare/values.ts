/**
 * Value normalization and ordering for table compare. Pure: no VS Code or driver imports,
 * so the merge and the sync script can be unit tested.
 */
import type { CellValue } from '../../shared/types';

/** How a column's values are compared. */
export type ValueKind = 'numeric' | 'boolean' | 'temporal' | 'text';

/**
 * How a key column is ordered. Numeric keys are ordered by number; every other key is ordered by
 * its text form in code point order, which the database reproduces with a binary collation.
 */
export type KeyKind = 'numeric' | 'text';

const NUMERIC_TYPE =
  /^(?:u?(?:tiny|small|medium|big|huge)?int(?:eger)?\d*|bignum|(?:small|big)?serial\d*|numeric|decimal|dec|real|double(?: precision)?|float\d*|number|year)\b/i;
const BOOLEAN_TYPE = /^bool(?:ean)?\b/i;
const TEMPORAL_TYPE = /^(?:date|time(?:_ns)?|timestamp(?:_(?:s|ms|ns))?|timestamptz_ns|datetime)\b/i;

export function kindOfType(dataType: string): ValueKind {
  const type = dataType.trim();
  if (BOOLEAN_TYPE.test(type)) return 'boolean';
  if (NUMERIC_TYPE.test(type)) return 'numeric';
  if (TEMPORAL_TYPE.test(type)) return 'temporal';
  return 'text';
}

/** The comparison kind for a column whose two sides may have different types. */
export function combineKinds(source: ValueKind, target: ValueKind): ValueKind {
  if (source === target) return source;
  const pair = new Set([source, target]);
  if (pair.has('numeric') && pair.has('boolean')) return 'numeric';
  if (pair.has('temporal') && pair.has('text')) return 'temporal';
  return 'text';
}

/** Binary columns arrive as truncated hex previews, so they can be neither compared nor synced. */
export function isBinaryType(dataType: string): boolean {
  return /bytea|blob|binary/i.test(dataType);
}

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const MAX_EXPONENT = 400;

/**
 * Canonical text of a decimal number ("-12.5", "0", "1000"), or null when `text` is not a finite
 * decimal. Exact for any length, so big integers and NUMERIC values never lose digits.
 */
export function canonicalDecimal(text: string): string | null {
  const match = DECIMAL.exec(text.trim());
  if (!match) return null;
  const [, sign, intPart = '', fracPart = '', expText] = match;
  if (intPart.length === 0 && fracPart.length === 0) return null;
  const exponent = expText === undefined ? 0 : Number(expText);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > MAX_EXPONENT) return null;
  let digits = intPart + fracPart;
  let point = intPart.length + exponent;
  if (point < 0) {
    digits = '0'.repeat(-point) + digits;
    point = 0;
  } else if (point > digits.length) {
    digits = digits + '0'.repeat(point - digits.length);
  }
  const whole = digits.slice(0, point).replace(/^0+/, '') || '0';
  const fraction = digits.slice(point).replace(/0+$/, '');
  const body = fraction ? `${whole}.${fraction}` : whole;
  return sign === '-' && body !== '0' ? `-${body}` : body;
}

/** Orders two canonical decimals (see canonicalDecimal). */
export function compareCanonical(a: string, b: string): number {
  const negA = a.startsWith('-');
  const negB = b.startsWith('-');
  if (negA !== negB) return negA ? -1 : 1;
  const magnitude = compareMagnitude(negA ? a.slice(1) : a, negB ? b.slice(1) : b);
  return negA ? -magnitude : magnitude;
}

function compareMagnitude(a: string, b: string): number {
  const [aInt, aFrac = ''] = a.split('.');
  const [bInt, bFrac = ''] = b.split('.');
  if (aInt.length !== bInt.length) return aInt.length < bInt.length ? -1 : 1;
  if (aInt !== bInt) return aInt < bInt ? -1 : 1;
  const width = Math.max(aFrac.length, bFrac.length);
  const x = aFrac.padEnd(width, '0');
  const y = bFrac.padEnd(width, '0');
  return x === y ? 0 : x < y ? -1 : 1;
}

/** Maps a UTF-16 code unit so that unit order matches code point (and UTF-8 byte) order. */
function codePointRank(unit: number): number {
  if (unit < 0xd800) return unit;
  // Surrogates encode code points above U+FFFF, so they must sort after U+E000–U+FFFF.
  return unit >= 0xe000 ? unit - 0x800 : unit + 0x2000;
}

/** Code point order, the order of PostgreSQL's "C" collation, MySQL BINARY and SQLite BINARY on UTF-8. */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return codePointRank(x) < codePointRank(y) ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** Text form of a key value, matching what CAST(... AS text) gives on the server. */
export function keyText(value: CellValue): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function numericKey(value: CellValue): string {
  const text = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  const canonical = canonicalDecimal(text);
  if (canonical === null) {
    throw new Error(`Key value "${text}" is not a number, but its column has a numeric type`);
  }
  return canonical;
}

/** Orders two non-NULL key values of the given kind. */
export function compareKeyValue(a: CellValue, b: CellValue, kind: KeyKind): number {
  return kind === 'numeric' ? compareCanonical(numericKey(a), numericKey(b)) : compareCodePoints(keyText(a), keyText(b));
}

/** Orders two composite keys column by column. */
export function compareKeys(a: readonly CellValue[], b: readonly CellValue[], kinds: readonly KeyKind[]): number {
  for (let i = 0; i < kinds.length; i += 1) {
    const c = compareKeyValue(a[i], b[i], kinds[i]);
    if (c !== 0) return c;
  }
  return 0;
}

const TRUE_TEXT = new Set(['1', 't', 'true', 'y', 'yes', 'on']);
const FALSE_TEXT = new Set(['0', 'f', 'false', 'n', 'no', 'off']);

function normalizeBoolean(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? '1' : '0';
  const text = String(value).trim().toLowerCase();
  if (TRUE_TEXT.has(text)) return '1';
  if (FALSE_TEXT.has(text)) return '0';
  return `text:${String(value)}`;
}

function normalizeNumeric(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? '1' : '0';
  return canonicalDecimal(String(value)) ?? `text:${String(value)}`;
}

/** "2024-01-02T03:04:05.500Z" and "2024-01-02 03:04:05.5+00" are the same instant written differently. */
function normalizeTemporal(value: string | number | boolean): string {
  return String(value)
    .trim()
    .replace(/^(\d{4}-\d{2}-\d{2})T/, '$1 ')
    .replace(/(\d{2}:\d{2}:\d{2})\.(\d*?)0*(?=$|[-+Z ])/, (_m, time: string, frac: string) => (frac ? `${time}.${frac}` : time))
    .replace(/(?:Z|[+-]00(?::?00)?)$/, '+00');
}

/** Comparable text of a cell; equal outputs mean equal values. NULL stays null. */
export function normalizeValue(value: CellValue, kind: ValueKind): string | null {
  if (value === null) return null;
  switch (kind) {
    case 'numeric':
      return normalizeNumeric(value);
    case 'boolean':
      return normalizeBoolean(value);
    case 'temporal':
      return normalizeTemporal(value);
    case 'text':
      return typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  }
}

export function valuesEqual(a: CellValue, b: CellValue, kind: ValueKind): boolean {
  return normalizeValue(a, kind) === normalizeValue(b, kind);
}
