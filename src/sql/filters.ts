import { MAX_TABLE_FILTERS, type ColumnFilter, type FilterOperator, type TableQuery } from '../shared/protocol';
import { assertNever } from '../shared/dialects';
import type { CellValue, ColumnInfo, Dialect } from '../shared/types';
import { isBinaryType } from '../adapters/values';
import { placeholder, quoteIdent } from './dialect';
import { blankCommentsAndStrings } from './statementSafety';

export const MAX_FILTERS = MAX_TABLE_FILTERS;
const MAX_IN_VALUES = 1000;
const MAX_TEXT = 10_000;
const OPERATORS: ReadonlySet<FilterOperator> = new Set([
  'eq', 'neq', 'contains', 'notContains', 'startsWith', 'endsWith', 'gt', 'gte', 'lt', 'lte', 'in', 'isNull', 'notNull',
]);

export interface BuiltWhere {
  /** Condition without the WHERE keyword; placeholders start at 1. Empty when nothing filters. */
  readonly text: string;
  readonly params: readonly CellValue[];
}

/** Text form of a column, for LIKE matching on any type. */
function asText(dialect: Dialect, column: string): string {
  return `CAST(${quoteIdent(dialect, column)} AS ${dialect === 'mysql' ? 'CHAR' : 'TEXT'})`;
}

/** "!" escapes LIKE wildcards; it needs no special quoting in any dialect. */
function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (c) => `!${c}`);
}

function likeClause(dialect: Dialect, column: string, ph: string, negate: boolean): string {
  // Case-insensitive everywhere: ILIKE on PostgreSQL and DuckDB, LOWER() elsewhere.
  const not = negate ? 'NOT ' : '';
  return dialect === 'postgres' || dialect === 'duckdb'
    ? `${asText(dialect, column)} ${not}ILIKE ${ph} ESCAPE '!'`
    : `LOWER(${asText(dialect, column)}) ${not}LIKE LOWER(${ph}) ESCAPE '!'`;
}

/**
 * Placeholders would be filled with the filter values. MySQL's driver formats "?" client-side, even
 * inside strings, so the whole text counts there. PostgreSQL uses "$1"; its "?", "?|" and "?&" are
 * jsonb operators and must stay allowed.
 */
function hasPlaceholder(dialect: Dialect, where: string, blanked: string): boolean {
  switch (dialect) {
    case 'mysql':
      return where.includes('?');
    case 'sqlite':
      return blanked.includes('?');
    case 'duckdb':
      return /\?|\$\w/.test(blanked);
    case 'postgres':
      return /\$\d/.test(blanked);
    default:
      return assertNever(dialect);
  }
}

/** Validates untrusted query input from the webview. Throws with a message for the user. */
export function validateTableQuery(raw: unknown, columns: readonly ColumnInfo[]): TableQuery {
  if (raw === undefined || raw === null) {
    return { filters: [], search: '', where: '' };
  }
  if (typeof raw !== 'object') throw new Error('Filters are malformed');
  const record = raw as Record<string, unknown>;
  const names = new Set(columns.map((c) => c.name));
  const rawFilters = Array.isArray(record.filters) ? record.filters : [];
  if (rawFilters.length > MAX_FILTERS) throw new Error(`Use at most ${MAX_FILTERS} filters`);
  const filters = rawFilters.map((f: unknown): ColumnFilter => {
    const filter = (f ?? {}) as Record<string, unknown>;
    const column = typeof filter.column === 'string' ? filter.column : '';
    const op = filter.op as FilterOperator;
    const value = typeof filter.value === 'string' ? filter.value : '';
    if (!names.has(column)) throw new Error(`Unknown column "${column}" in filter`);
    if (!OPERATORS.has(op)) throw new Error('Unknown filter operator');
    if (value.length > MAX_TEXT) throw new Error('Filter value is too long');
    return { column, op, value };
  });
  const search = typeof record.search === 'string' ? record.search.slice(0, MAX_TEXT) : '';
  const where = typeof record.where === 'string' ? record.where.slice(0, MAX_TEXT) : '';
  return { filters, search, where };
}

/**
 * Builds a parameterized WHERE condition from column filters, a search across all text-castable
 * columns, and the user's own WHERE text (their SQL, as in the query editor; run as one condition).
 */
export function buildFilterWhere(dialect: Dialect, columns: readonly ColumnInfo[], query: TableQuery): BuiltWhere {
  const parts: string[] = [];
  const params: CellValue[] = [];
  const next = (value: CellValue): string => {
    params.push(value);
    return placeholder(dialect, params.length);
  };

  for (const f of query.filters) {
    const col = quoteIdent(dialect, f.column);
    switch (f.op) {
      case 'isNull':
        parts.push(`${col} IS NULL`);
        break;
      case 'notNull':
        parts.push(`${col} IS NOT NULL`);
        break;
      case 'contains':
        parts.push(likeClause(dialect, f.column, next(`%${escapeLike(f.value)}%`), false));
        break;
      case 'notContains':
        // Empty (NULL) values do not contain the text, so they match.
        parts.push(`(${likeClause(dialect, f.column, next(`%${escapeLike(f.value)}%`), true)} OR ${col} IS NULL)`);
        break;
      case 'neq':
        // "Not equal to x" includes empty (NULL) values, as users expect.
        parts.push(`(${col} <> ${next(f.value)} OR ${col} IS NULL)`);
        break;
      case 'startsWith':
        parts.push(likeClause(dialect, f.column, next(`${escapeLike(f.value)}%`), false));
        break;
      case 'endsWith':
        parts.push(likeClause(dialect, f.column, next(`%${escapeLike(f.value)}`), false));
        break;
      case 'in': {
        const values = f.value.split(',').map((v) => v.trim()).filter(Boolean);
        if (!values.length) throw new Error(`Enter values for "${f.column} in", separated by commas`);
        if (values.length > MAX_IN_VALUES) throw new Error(`Use at most ${MAX_IN_VALUES} values in one "in" filter`);
        parts.push(`${col} IN (${values.map((v) => next(v)).join(', ')})`);
        break;
      }
      default: {
        const sign = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op];
        parts.push(`${col} ${sign} ${next(f.value)}`);
      }
    }
  }

  const search = query.search.trim();
  if (search) {
    const searchable = columns.filter((c) => !isBinaryType(c.dataType));
    if (searchable.length) {
      const pattern = `%${escapeLike(search)}%`;
      parts.push(`(${searchable.map((c) => likeClause(dialect, c.name, next(pattern), false)).join(' OR ')})`);
    }
  }

  const where = query.where.trim();
  if (where) {
    const blanked = blankCommentsAndStrings(where, dialect === 'mysql');
    if (blanked.includes(';')) {
      throw new Error('The WHERE condition cannot contain a semicolon.');
    }
    if (hasPlaceholder(dialect, where, blanked)) {
      throw new Error('The WHERE condition cannot contain parameter placeholders (? or $1). Write the values directly.');
    }
    // New lines keep a trailing "-- comment" from swallowing the rest of the statement.
    parts.push(`(\n${where}\n)`);
  }

  return { text: parts.join(' AND '), params };
}
