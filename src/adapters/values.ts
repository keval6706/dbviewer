import type { CellValue } from '../shared/types';

const MAX_BINARY_PREVIEW_BYTES = 64;

function bytesToHex(bytes: Uint8Array): string {
  const shown = bytes.subarray(0, MAX_BINARY_PREVIEW_BYTES);
  const hex = Array.from(shown, (b) => b.toString(16).padStart(2, '0')).join('');
  const suffix = bytes.length > MAX_BINARY_PREVIEW_BYTES ? `… (${bytes.length} bytes)` : '';
  return `0x${hex}${suffix}`;
}

/** Converts any driver value into something JSON can carry without losing meaning. */
export function toCellValue(value: unknown): CellValue {
  if (value === null || value === undefined) {
    return null;
  }
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'bigint':
      return value.toString();
    default:
      break;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  if (value instanceof Uint8Array) {
    return bytesToHex(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function toCellRow(values: readonly unknown[]): CellValue[] {
  return values.map(toCellValue);
}

/** Column types whose values are shown as hex previews and must not be edited. */
export function isBinaryType(dataType: string): boolean {
  return /bytea|blob|binary/i.test(dataType);
}

/**
 * Types whose loaded value compares exactly with `=` when sent back as a parameter: integers,
 * exact decimals, text, UUIDs, booleans, and date/time types (kept as server text). This is an
 * allowlist, so anything unknown (interval, bit, JSON, arrays, geometry, floats, domains, custom
 * types) is skipped by the concurrent-change check instead of causing false conflicts or errors.
 */
const COMPARABLE =
  /^(?:u?(?:tiny|small|medium|big|huge)?int(?:eger)?\d*|(?:small|big)?serial\d*|numeric|decimal|dec|bool(?:ean)?|uuid|citext|(?:tiny|medium|long)?text|(?:var)?char|character(?: varying)?|varchar2?|date|datetime|time|timestamp(?:_(?:s|ms|ns))?|timestamptz_ns|year|enum|set)\b/i;

export function isComparableType(dataType: string): boolean {
  const type = dataType.trim();
  return COMPARABLE.test(type) && !/\[\]|\barray\b/i.test(type);
}
