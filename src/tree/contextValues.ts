/** Tree contextValues of relation nodes. Pure, unit-tested; package.json menus match on them. */
import type { TableKind } from '../adapters/types';
import type { Dialect } from '../shared/types';

const KIND_SUFFIX: Readonly<Record<TableKind, string>> = {
  table: '',
  view: '.view',
  materializedView: '.matview',
  foreignTable: '.foreign',
};

/**
 * `table`, `table.view`, `table.matview` or `table.foreign`, with `.favorite` appended for favorites.
 * Tables of DuckDB are `table.duckdb`: Import Data does not work there, and its menu matches plain
 * `table` only. Every value starts with `table`, so menus meant for all relations can match `/^table/`,
 * while table-only actions match `/^table(\.duckdb)?(\.favorite)?$/`.
 */
export function relationContextValue(kind: TableKind, favorite: boolean, dialect?: Dialect): string {
  const suffix = kind === 'table' && dialect === 'duckdb' ? '.duckdb' : KIND_SUFFIX[kind];
  return `table${suffix}${favorite ? '.favorite' : ''}`;
}

/**
 * `connection.connected` or `connection.disconnected`, with `duckdb.` in the middle for DuckDB, which
 * has no monitor, backup or CREATE DATABASE: their menus match the plain values only.
 */
export function connectionContextValue(dialect: Dialect, connected: boolean): string {
  return `connection.${dialect === 'duckdb' ? 'duckdb.' : ''}${connected ? 'connected' : 'disconnected'}`;
}

/** MySQL schemas are databases, so they offer database actions; DuckDB cannot rename a schema. */
export function schemaContextValue(dialect: Dialect | undefined): string {
  return dialect === 'mysql' || dialect === 'duckdb' ? `schema.${dialect}` : 'schema';
}

/** Every relation contextValue, for tests and documentation. */
export const RELATION_CONTEXT_VALUES: readonly string[] = [
  ...(Object.keys(KIND_SUFFIX) as TableKind[]).map((kind) => [kind, undefined] as const),
  ['table', 'duckdb'] as const,
].flatMap(([kind, dialect]) => [relationContextValue(kind, false, dialect), relationContextValue(kind, true, dialect)]);
