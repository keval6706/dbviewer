/** Crow's-foot cardinality of a foreign key, shared by the Mermaid and PlantUML exports. Pure, unit-tested. */
import { relationColumnPairs, type ErdModel, type ErdRelation, type ErdTable } from '../../shared/erdProtocol';

/** Referenced side: exactly one (`||`) when every referencing column is NOT NULL, otherwise zero or one (`|o`). */
export type ParentEnd = '||' | '|o';
/** Referencing side: zero or one (`o|`) when the foreign key columns are unique, otherwise zero or more (`o{`). */
export type ChildEnd = 'o|' | 'o{';

export interface Cardinality {
  readonly parent: ParentEnd;
  readonly child: ChildEnd;
}

/** Whether the columns hold unique values: some unique key lies entirely within them. */
export function isUniqueColumnSet(table: ErdTable, columns: readonly string[]): boolean {
  const set = new Set(columns);
  return table.uniqueKeys.some((key) => key.length > 0 && key.every((c) => set.has(c)));
}

export function relationCardinality(source: ErdTable, relation: ErdRelation): Cardinality {
  const required = relation.sourceColumns.every((name) => source.columns.find((c) => c.name === name)?.nullable === false);
  return {
    parent: required ? '||' : '|o',
    child: isUniqueColumnSet(source, relation.sourceColumns) ? 'o|' : 'o{',
  };
}

/** "a → x, b → y": the column pairs of a foreign key. */
export const columnPairs: (relation: ErdRelation) => string = relationColumnPairs;

/** The model restricted to the given tables (all when `ids` is empty) and the relations between them. */
export function pickTables(model: ErdModel, ids: readonly string[]): ErdModel {
  if (ids.length === 0) return model;
  const keep = new Set(ids);
  return {
    ...model,
    tables: model.tables.filter((t) => keep.has(t.id)),
    relations: model.relations.filter((r) => keep.has(r.sourceTable) && keep.has(r.targetTable)),
  };
}

/** Table name as shown in exports: qualified only when the diagram spans several schemas. */
export function exportName(model: ErdModel, table: ErdTable): string {
  return model.schemas.length > 1 ? `${table.schema}.${table.name}` : table.name;
}
