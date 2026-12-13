import { hasMainSchema } from '../shared/dialects';
import type { Dialect } from '../shared/types';
import { quoteIdent } from './dialect';

/**
 * Words that are reserved (or reserved in some context) in PostgreSQL, MySQL or SQLite.
 * A name in this list is always quoted, so text built from it parses in every dialect.
 */
const RESERVED: ReadonlySet<string> = new Set([
  'add', 'all', 'alter', 'analyse', 'analyze', 'and', 'any', 'array', 'as', 'asc', 'asymmetric', 'authorization',
  'between', 'binary', 'both', 'by', 'case', 'cast', 'change', 'check', 'collate', 'column', 'constraint', 'create',
  'cross', 'current_catalog', 'current_date', 'current_role', 'current_schema', 'current_time', 'current_timestamp',
  'current_user', 'database', 'databases', 'default', 'deferrable', 'delete', 'desc', 'describe', 'distinct', 'do',
  'drop', 'else', 'end', 'escape', 'except', 'exists', 'explain', 'false', 'fetch', 'for', 'foreign', 'freeze', 'from',
  'full', 'glob', 'grant', 'group', 'having', 'if', 'ilike', 'in', 'index', 'initially', 'inner', 'insert', 'intersect',
  'interval', 'into', 'is', 'isnull', 'join', 'key', 'keys', 'lateral', 'leading', 'left', 'like', 'limit', 'localtime',
  'localtimestamp', 'match', 'natural', 'not', 'notnull', 'null', 'offset', 'on', 'only', 'or', 'order', 'outer',
  'over', 'overlaps', 'partition', 'placing', 'primary', 'range', 'recursive', 'references', 'regexp', 'rename',
  'replace', 'returning', 'right', 'row', 'rows', 'schema', 'select', 'session_user', 'set', 'show', 'similar', 'some',
  'symmetric', 'table', 'tablesample', 'then', 'to', 'trailing', 'trigger', 'true', 'union', 'unique', 'update',
  'usage', 'use', 'user', 'using', 'values', 'variadic', 'verbose', 'view', 'when', 'where', 'window', 'with',
]);

/** Words that only DuckDB reserves. */
const DUCKDB_RESERVED: ReadonlySet<string> = new Set([
  'anti', 'asof', 'at', 'columns', 'concurrently', 'generated', 'lambda', 'map', 'pivot', 'pivot_longer', 'pivot_wider',
  'positional', 'qualify', 'semi', 'struct', 'summarize', 'try_cast', 'tuple', 'unpack', 'unpivot',
]);

function isReserved(dialect: Dialect, name: string): boolean {
  const word = name.toLowerCase();
  return RESERVED.has(word) || (dialect === 'duckdb' && DUCKDB_RESERVED.has(word));
}

/** Names usable without quotes. PostgreSQL folds unquoted names to lower case, so only lower case is safe there. */
const PLAIN: Readonly<Record<Dialect, RegExp>> = {
  postgres: /^[a-z_][a-z0-9_]*$/,
  mysql: /^[A-Za-z_][A-Za-z0-9_]*$/,
  sqlite: /^[A-Za-z_][A-Za-z0-9_]*$/,
  // Names keep their case and match in any case.
  duckdb: /^[A-Za-z_][A-Za-z0-9_]*$/,
};

/** The name as written in SQL: bare when that is unambiguous, otherwise quoted for the dialect. */
export function quoteIdentIfNeeded(dialect: Dialect, name: string): string {
  if (PLAIN[dialect].test(name) && !isReserved(dialect, name)) {
    return name;
  }
  return quoteIdent(dialect, name);
}

/** `schema.name`, each part quoted only when needed. The `main` schema of SQLite and DuckDB and a missing schema are left out. */
export function qualifiedNameIfNeeded(dialect: Dialect, schema: string | undefined, name: string): string {
  const object = quoteIdentIfNeeded(dialect, name);
  if (!schema || (hasMainSchema(dialect) && schema === 'main')) {
    return object;
  }
  return `${quoteIdentIfNeeded(dialect, schema)}.${object}`;
}
