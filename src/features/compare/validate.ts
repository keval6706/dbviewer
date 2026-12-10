/**
 * Shape checks for messages from the compare webview. Pure. These only check types and sizes;
 * the panel then checks names against the saved connections and the database catalog.
 */
import type { CompareSide, OptionLevel, TableSelection } from '../../shared/compareProtocol';

const MAX_NAME = 512;
const MAX_COLUMNS = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function name(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_NAME || value.includes('\0')) {
    throw new Error(`Invalid ${what}`);
  }
  return value;
}

export function optionalName(value: unknown, what: string): string | null {
  return value === null || value === undefined || value === '' ? null : name(value, what);
}

export function side(value: unknown): CompareSide {
  if (value !== 'source' && value !== 'target') throw new Error('Invalid side');
  return value;
}

export function level(value: unknown): OptionLevel {
  if (value !== 'databases' && value !== 'schemas' && value !== 'tables') throw new Error('Invalid list request');
  return value;
}

export function requestId(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0;
}

export function selection(value: unknown, what: string): TableSelection {
  if (!isRecord(value)) throw new Error(`Choose the ${what} table`);
  return {
    connectionId: name(value.connectionId, `${what} connection`),
    database: optionalName(value.database, `${what} database`),
    schema: name(value.schema, `${what} schema`),
    table: name(value.table, `${what} table`),
  };
}

export function columnList(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_COLUMNS) throw new Error(`Invalid ${what}`);
  return value.map((v) => name(v, what));
}

