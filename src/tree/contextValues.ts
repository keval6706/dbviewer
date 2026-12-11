/** Tree contextValues of relation nodes. Pure, unit-tested; package.json menus match on them. */
import type { TableKind } from '../adapters/types';

const KIND_SUFFIX: Readonly<Record<TableKind, string>> = {
  table: '',
  view: '.view',
  materializedView: '.matview',
  foreignTable: '.foreign',
};

/**
 * `table`, `table.view`, `table.matview` or `table.foreign`, with `.favorite` appended for favorites.
 * Every value starts with `table`, so menus meant for all relations can match `/^table/`,
 * while table-only actions match `/^table(\.favorite)?$/`.
 */
export function relationContextValue(kind: TableKind, favorite: boolean): string {
  return `table${KIND_SUFFIX[kind]}${favorite ? '.favorite' : ''}`;
}

/** Every relation contextValue, for tests and documentation. */
export const RELATION_CONTEXT_VALUES: readonly string[] = (Object.keys(KIND_SUFFIX) as TableKind[]).flatMap((kind) => [
  relationContextValue(kind, false),
  relationContextValue(kind, true),
]);
