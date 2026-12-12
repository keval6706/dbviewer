import type { ColumnInfo } from '../src/shared/types';

/** Which input a column is edited with. */
export type EditorKind =
  | 'enum'
  | 'set'
  | 'boolean'
  | 'integer'
  | 'decimal'
  | 'date'
  | 'datetime'
  | 'time'
  | 'json'
  | 'uuid'
  | 'text'
  | 'string'
  | 'binary';

/** DuckDB's LIST, ARRAY, STRUCT, MAP and UNION (always upper case), whose values are JSON text. */
const DUCKDB_NESTED = /^(?:STRUCT|MAP|UNION|TUPLE)\b|[A-Z)\]]\[\d*\]$/;

export function editorKind(column: Pick<ColumnInfo, 'dataType' | 'enumValues' | 'multiValue'>): EditorKind {
  const type = column.dataType.trim().toLowerCase();
  if (column.enumValues?.length) return column.multiValue ? 'set' : 'enum';
  if (/bytea|blob|binary/.test(type)) return 'binary';
  if (DUCKDB_NESTED.test(column.dataType.trim())) return 'json';
  if (/^bool/.test(type) || /^tinyint\(1\)/.test(type)) return 'boolean';
  if (/json/.test(type)) return 'json';
  if (/^(timestamp|datetime)/.test(type)) return 'datetime';
  if (/^date$/.test(type)) return 'date';
  if (/^time/.test(type)) return 'time';
  if (/^u?(tiny|small|medium|big|huge)?int(?!erval)|^bignum|serial|^year/.test(type)) return 'integer';
  if (/^(numeric|decimal|dec|real|double|float|money)/.test(type)) return 'decimal';
  if (/^uuid/.test(type)) return 'uuid';
  if (/text|clob|^character varying$|^varchar$|^xml/.test(type)) return 'text';
  return 'string';
}

/** True when a timestamp column stores a time zone (its text ends with an offset). */
export function hasTimeZone(dataType: string): boolean {
  return /with time zone|timestamptz|timetz/i.test(dataType);
}

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}(:?\d{2})?)?$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}(:?\d{2})?|Z)?$/;

/** Checks a value typed for a column. Returns a message, or null when it is acceptable. */
export function validateValue(column: ColumnInfo, value: string | null): string | null {
  if (value === null) {
    return column.nullable ? null : 'This column cannot be NULL';
  }
  const kind = editorKind(column);
  const text = value.trim();
  switch (kind) {
    case 'integer':
      return INTEGER.test(text) ? null : 'Enter a whole number';
    case 'decimal':
      return DECIMAL.test(text) ? null : 'Enter a number';
    case 'uuid':
      return UUID.test(text) ? null : 'Enter a UUID like 123e4567-e89b-12d3-a456-426614174000';
    case 'date':
      return DATE.test(text) ? null : 'Pick a date';
    case 'datetime':
      return DATETIME.test(text) ? null : 'Pick a date and time';
    case 'time':
      return TIME.test(text) ? null : 'Enter a time like 14:30:00';
    case 'enum':
      return column.enumValues?.includes(value) ? null : 'Choose one of the allowed values';
    case 'set':
      return value === '' || value.split(',').every((v) => column.enumValues?.includes(v)) ? null : 'Choose from the allowed values';
    case 'json':
      try {
        JSON.parse(value);
        return null;
      } catch (error) {
        return `Invalid JSON: ${(error as Error).message}`;
      }
    case 'boolean':
      return /^(true|false)$/i.test(text) ? null : 'Choose true or false';
    default:
      return null;
  }
}

/**
 * Splits database timestamp text into the part a date picker edits and the parts it cannot show,
 * e.g. "2026-11-02 10:01:00.123456+05:30" -> base "2026-11-02 10:01:00", fraction ".123456", zone "+05:30".
 */
export function splitTimestamp(text: string): { base: string; fraction: string; zone: string } {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(text.trim());
  if (!match) {
    return { base: text, fraction: '', zone: '' };
  }
  return { base: `${match[1]} ${match[2]}:${match[3] ?? '00'}`, fraction: match[4] ?? '', zone: match[5] ?? '' };
}
