/**
 * SQL for reading a table in key order, one page at a time (keyset pagination).
 * Text keys are ordered by their text in a binary collation so every database orders them the
 * same way as compareCodePoints; numeric keys keep the column's own order (and its index).
 */
import { assertNever } from '../../shared/dialects';
import type { CellValue, Dialect, TableRef } from '../../shared/types';
import { placeholder, qualifiedName, quoteIdent } from '../../sql/dialect';
import type { KeyKind } from './values';

export interface KeyColumn {
  readonly name: string;
  readonly kind: KeyKind;
}

export interface PageQuerySpec {
  readonly dialect: Dialect;
  readonly table: TableRef;
  readonly keys: readonly KeyColumn[];
  /** Compared columns, selected after the keys. */
  readonly values: readonly string[];
}

export interface BuiltQuery {
  readonly sql: string;
  readonly params: readonly CellValue[];
}

/** The expression a key is ordered and compared by. */
export function keyExpression(dialect: Dialect, key: KeyColumn): string {
  const column = quoteIdent(dialect, key.name);
  if (key.kind === 'numeric') return column;
  switch (dialect) {
    case 'postgres':
      return `CAST(${column} AS text) COLLATE "C"`;
    case 'mysql':
      return `CAST(${column} AS BINARY)`;
    case 'sqlite':
      return `CAST(${column} AS TEXT) COLLATE BINARY`;
    case 'duckdb':
      // DuckDB compares text byte by byte unless a collation is set.
      return `CAST(${column} AS VARCHAR)`;
    default:
      return assertNever(dialect);
  }
}

function notNull(dialect: Dialect, keys: readonly KeyColumn[]): string {
  return keys.map((k) => `${quoteIdent(dialect, k.name)} IS NOT NULL`).join(' AND ');
}

/** `(k1 > a) OR (k1 = a AND k2 > b) …`, which every dialect supports and plans well. */
function afterCondition(dialect: Dialect, keys: readonly KeyColumn[], after: readonly CellValue[], startIndex: number): BuiltQuery {
  const params: CellValue[] = [];
  const next = (value: CellValue) => {
    params.push(value);
    return placeholder(dialect, startIndex + params.length - 1);
  };
  const branches = keys.map((key, i) => {
    const equal = keys.slice(0, i).map((k, j) => `${keyExpression(dialect, k)} = ${next(after[j])}`);
    return `(${[...equal, `${keyExpression(dialect, key)} > ${next(after[i])}`].join(' AND ')})`;
  });
  return { sql: `(${branches.join(' OR ')})`, params };
}

/** One page of rows strictly after `after` (or from the start when null), in key order. */
export function buildPageQuery(spec: PageQuerySpec, after: readonly CellValue[] | null, limit: number): BuiltQuery {
  if (spec.keys.length === 0) throw new Error('At least one key column is needed');
  if (!Number.isInteger(limit) || limit <= 0) throw new Error(`Invalid page size: ${limit}`);
  if (after !== null && (after.length !== spec.keys.length || after.some((v) => v === null))) {
    throw new Error('Keyset position must have one non-NULL value per key column');
  }
  const { dialect } = spec;
  const columns = [...spec.keys.map((k) => k.name), ...spec.values].map((c) => quoteIdent(dialect, c)).join(', ');
  const position = after === null ? null : afterCondition(dialect, spec.keys, after, 1);
  const where = position ? `${notNull(dialect, spec.keys)} AND ${position.sql}` : notNull(dialect, spec.keys);
  const order = spec.keys.map((k) => `${keyExpression(dialect, k)} ASC`).join(', ');
  return {
    sql: `SELECT ${columns} FROM ${qualifiedName(dialect, spec.table)} WHERE ${where} ORDER BY ${order} LIMIT ${limit}`,
    params: position?.params ?? [],
  };
}

/** Counts rows that cannot be compared because a key column is NULL. */
export function buildNullKeyCount(dialect: Dialect, table: TableRef, keys: readonly string[]): string {
  const condition = keys.map((k) => `${quoteIdent(dialect, k)} IS NULL`).join(' OR ');
  return `SELECT COUNT(*) FROM ${qualifiedName(dialect, table)} WHERE ${condition}`;
}
