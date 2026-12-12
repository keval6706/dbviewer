/** Converts DuckDB values to JSON-safe cells without losing precision. */
import type { DuckDBType, DuckDBValue } from '@duckdb/node-api';
import type { DuckDBModule } from '../../duckdb/engine';
import type { CellValue } from '../../shared/types';
import { toCellValue } from '../values';

const MICROS_PER_MILLI = 1000n;
const NANOS_PER_MILLI = 1_000_000n;
/** JavaScript dates end here; instants outside get a UTC offset. */
const MAX_DATE_MILLIS = 8_640_000_000_000_000n;
const INFINITE = 9_223_372_036_854_775_807n;
/** Every decimal with this many digits survives a round trip through a JavaScript number. */
const EXACT_DIGITS = 15;

export type CellConverter = (value: DuckDBValue, type: DuckDBType) => CellValue;

/** Like the other adapters' integers: a number when it is exact, otherwise its digits as text. */
function integerCell(value: bigint): CellValue {
  const asNumber = Number(value);
  return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
}

/** The shortest decimal that is the same 32-bit float: 3.14, not 3.140000104904175. */
function shortestFloat(value: number): number {
  for (let digits = 1; digits <= 9; digits += 1) {
    const candidate = Number(value.toPrecision(digits));
    if (Math.fround(candidate) === value) return candidate;
  }
  return value;
}

/** The local UTC offset at an instant, in seconds. */
function offsetSeconds(millis: bigint): number {
  const inRange = millis <= MAX_DATE_MILLIS && millis >= -MAX_DATE_MILLIS;
  return inRange ? Math.round(-new Date(Number(millis)).getTimezoneOffset() * 60) : 0;
}

function offsetText(seconds: number): string {
  const total = Math.abs(seconds);
  const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, '0'));
  const shown = parts[2] !== '00' ? parts : parts[1] !== '00' ? parts.slice(0, 2) : parts.slice(0, 1);
  return `${seconds < 0 ? '-' : '+'}${shown.join(':')}`;
}

export function createCellConverter(duckdb: DuckDBModule): CellConverter {
  const { DuckDBTypeId } = duckdb;

  /** Text of a point in time with the offset that applied then, so summer and winter times are both right. */
  function zonedText(value: DuckDBValue): string | undefined {
    if (value instanceof duckdb.DuckDBTimestampTZValue) {
      if (value.micros === INFINITE || value.micros === -INFINITE) return value.toString();
      const offset = offsetSeconds(value.micros / MICROS_PER_MILLI);
      return `${new duckdb.DuckDBTimestampValue(value.micros + BigInt(offset) * 1_000_000n).toString()}${offsetText(offset)}`;
    }
    if (value instanceof duckdb.DuckDBTimestampTZNanosecondsValue) {
      if (value.nanos === INFINITE || value.nanos === -INFINITE) return value.toString();
      const offset = offsetSeconds(value.nanos / NANOS_PER_MILLI);
      return `${new duckdb.DuckDBTimestampNanosecondsValue(value.nanos + BigInt(offset) * 1_000_000_000n).toString()}${offsetText(offset)}`;
    }
    if (value instanceof duckdb.DuckDBDateValue) {
      if (value.days === duckdb.DuckDBDateValue.PosInf.days) return 'infinity';
      if (value.days === duckdb.DuckDBDateValue.NegInf.days) return '-infinity';
      return value.toString();
    }
    return undefined;
  }

  function scalar(value: DuckDBValue, type: DuckDBType | undefined): CellValue {
    if (value === null || value === undefined) return null;
    if (typeof value === 'bigint') return integerCell(value);
    if (typeof value === 'number') {
      return toCellValue(type?.typeId === DuckDBTypeId.FLOAT && Number.isFinite(value) ? shortestFloat(value) : value);
    }
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (value instanceof duckdb.DuckDBBlobValue || value instanceof duckdb.DuckDBGeometryValue) return toCellValue(value.bytes);
    return zonedText(value) ?? String(value);
  }

  /** Types of the children of a nested value, where the column type gives them. */
  const childType = (type: DuckDBType | undefined): DuckDBType | undefined =>
    type instanceof duckdb.DuckDBListType || type instanceof duckdb.DuckDBArrayType ? type.valueType : undefined;

  function list(items: readonly DuckDBValue[], typeAt: (index: number) => DuckDBType | undefined): string {
    return `[${items.map((item, i) => jsonText(item, typeAt(i))).join(',')}]`;
  }

  function object(entries: readonly (readonly [string, string])[]): string {
    return `{${entries.map(([key, json]) => `${JSON.stringify(key)}:${json}`).join(',')}}`;
  }

  /** JSON text of a nested value, or undefined when it is not nested. */
  function nested(value: DuckDBValue, type: DuckDBType | undefined): string | undefined {
    if (value instanceof duckdb.DuckDBListValue || value instanceof duckdb.DuckDBArrayValue) {
      return list(value.items, () => childType(type));
    }
    if (value instanceof duckdb.DuckDBTupleValue) {
      return list(value.items, () => undefined);
    }
    if (value instanceof duckdb.DuckDBStructValue) {
      const struct = type instanceof duckdb.DuckDBStructType ? type : undefined;
      const names = struct?.entryNames ?? Object.keys(value.entries);
      return object(names.map((name, i) => [name, jsonText(value.entries[name] ?? null, struct?.entryTypes[i])]));
    }
    if (value instanceof duckdb.DuckDBMapValue) {
      const map = type instanceof duckdb.DuckDBMapType ? type : undefined;
      // JSON keys are text, whatever the map's key type; DuckDB reads them back the same way.
      return object(value.entries.map((e) => [String(convert(e.key, map?.keyType)), jsonText(e.value, map?.valueType)]));
    }
    if (value instanceof duckdb.DuckDBUnionValue) {
      return object([[value.tag, jsonText(value.value, undefined)]]);
    }
    return undefined;
  }

  function jsonText(value: DuckDBValue, type: DuckDBType | undefined): string {
    if (value instanceof duckdb.DuckDBVariantValue) return jsonText(value.value, value.type);
    if (value instanceof duckdb.DuckDBDecimalValue) {
      const text = value.toString();
      // A JSON number when every reader gets the same value from it, otherwise text.
      return text.replace(/\D/g, '').replace(/^0+/, '').length <= EXACT_DIGITS ? text : JSON.stringify(text);
    }
    return nested(value, type) ?? JSON.stringify(scalar(value, type));
  }

  function convert(value: DuckDBValue, type: DuckDBType | undefined): CellValue {
    if (value instanceof duckdb.DuckDBVariantValue) return convert(value.value, value.type);
    return nested(value, type) ?? scalar(value, type);
  }

  return (value, type) => {
    try {
      return convert(value, type);
    } catch {
      // A type this version cannot format must not hide the rest of the result.
      return '(value cannot be shown)';
    }
  };
}
