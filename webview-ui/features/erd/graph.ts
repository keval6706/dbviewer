/** Pure helpers that decide what the diagram shows. Unit-tested. */
import { relationColumnPairs, type ErdModel, type ErdRelation, type ErdTable } from '../../../src/shared/erdProtocol';

export interface ViewFilter {
  /** Schemas to show; empty means all. */
  readonly schemas: readonly string[];
  /** Show only this table and the tables it is linked to by a foreign key. */
  readonly focus: string | null;
}

/** Label of a table: qualified only when the diagram spans several schemas. */
export function tableLabel(model: ErdModel, table: ErdTable): string {
  return model.schemas.length > 1 ? `${table.schema}.${table.name}` : table.name;
}

/** Tables linked to `id` by a foreign key in either direction, including `id` itself. */
export function neighbourhood(model: ErdModel, id: string): Set<string> {
  const result = new Set([id]);
  for (const r of model.relations) {
    if (r.sourceTable === id) result.add(r.targetTable);
    if (r.targetTable === id) result.add(r.sourceTable);
  }
  return result;
}

export function visibleTableIds(model: ErdModel, filter: ViewFilter): Set<string> {
  const schemas = new Set(filter.schemas);
  let ids = model.tables.filter((t) => schemas.size === 0 || schemas.has(t.schema)).map((t) => t.id);
  if (filter.focus && model.tables.some((t) => t.id === filter.focus)) {
    const near = neighbourhood(model, filter.focus);
    // The focused table's neighbours stay visible even when their schema is filtered out.
    ids = model.tables.filter((t) => near.has(t.id)).map((t) => t.id);
  }
  return new Set(ids);
}

/** Tables whose name (or schema.name) contains the search text, ignoring case. Empty search matches nothing. */
export function matchTables(model: ErdModel, search: string): Set<string> {
  const needle = search.trim().toLowerCase();
  if (!needle) return new Set();
  return new Set(
    model.tables
      .filter((t) => t.name.toLowerCase().includes(needle) || `${t.schema}.${t.name}`.toLowerCase().includes(needle))
      .map((t) => t.id),
  );
}

export type Side = 'left' | 'right';

/** Which sides an edge should leave and enter by, so it never wraps around a table. */
export function edgeSides(sourceCenterX: number, targetCenterX: number): { readonly source: Side; readonly target: Side } {
  return sourceCenterX <= targetCenterX ? { source: 'right', target: 'left' } : { source: 'left', target: 'right' };
}

export function handleId(kind: 'source' | 'target', side: Side, column: string): string {
  return `${kind}:${side}:${column}`;
}

/** Label drawn on an edge: the column pairs of a composite foreign key; single-column keys need none. */
export function relationLabel(relation: ErdRelation): string | undefined {
  return relation.sourceColumns.length > 1 ? relationColumnPairs(relation) : undefined;
}

/** Columns to highlight, per table id, for the given relations: both ends of every column pair. */
export function relationColumns(model: ErdModel, relationIds: ReadonlySet<string>): Map<string, ReadonlySet<string>> {
  const result = new Map<string, Set<string>>();
  const add = (table: string, columns: readonly string[]) => {
    const set = result.get(table) ?? new Set<string>();
    columns.forEach((c) => set.add(c));
    result.set(table, set);
  };
  for (const r of model.relations) {
    if (relationIds.has(r.id)) {
      add(r.sourceTable, r.sourceColumns);
      add(r.targetTable, r.targetColumns);
    }
  }
  return result;
}
