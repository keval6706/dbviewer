import type { ForeignKeyInfo, TableInfo } from '../../adapters/types';
import { erdTableId, type ErdModel, type ErdRelation, type ErdTable } from '../../shared/erdProtocol';
import type { ColumnInfo, Dialect } from '../../shared/types';

/** Catalog facts for one table, as read from the adapter. */
export interface LoadedTable {
  readonly info: TableInfo;
  readonly columns: readonly ColumnInfo[];
  readonly foreignKeys: readonly ForeignKeyInfo[];
  /** Column sets of unique indexes and constraints; the primary key is added from the columns. */
  readonly uniqueKeys?: readonly (readonly string[])[];
}

export interface ModelInput {
  readonly title: string;
  readonly dialect: Dialect;
  readonly schemas: readonly string[];
  readonly tables: readonly LoadedTable[];
  /** Tables found before the cap was applied; more than `tables.length` means some were left out. */
  readonly totalTables: number;
}

/** Tables the diagram shows: views have no keys, so they only add clutter. */
export function isDiagramTable(info: TableInfo): boolean {
  return info.kind === 'table' || info.kind === 'foreignTable';
}

/** Keeps at most `max` tables, in the order given. */
export function capTables<T>(tables: readonly T[], max: number): { readonly kept: readonly T[]; readonly dropped: number } {
  const limit = Math.max(1, Math.floor(max));
  return { kept: tables.slice(0, limit), dropped: Math.max(0, tables.length - limit) };
}

/** The primary key and every unique column set, without duplicates. */
function uniqueKeysOf(table: LoadedTable): (readonly string[])[] {
  const primary = table.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  const keys = [...(primary.length ? [primary] : []), ...(table.uniqueKeys ?? []).filter((k) => k.length > 0)];
  const seen = new Set<string>();
  return keys.filter((key) => {
    const id = JSON.stringify([...key].sort());
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map((key) => [...key]);
}

function toErdTable(table: LoadedTable): ErdTable {
  const fkColumns = new Set(table.foreignKeys.flatMap((fk) => fk.columns));
  return {
    id: erdTableId(table.info.schema, table.info.name),
    schema: table.info.schema,
    name: table.info.name,
    kind: table.info.kind,
    columns: table.columns.map((c) => ({
      name: c.name,
      dataType: c.dataType,
      nullable: c.nullable,
      primaryKey: c.isPrimaryKey,
      foreignKey: fkColumns.has(c.name),
    })),
    uniqueKeys: uniqueKeysOf(table),
  };
}

/** Foreign keys whose referenced table is also in the diagram; others have nothing to point at. */
function toRelations(tables: readonly LoadedTable[], present: ReadonlySet<string>): ErdRelation[] {
  return tables.flatMap((table) => {
    const source = erdTableId(table.info.schema, table.info.name);
    return table.foreignKeys
      .map((fk) => ({ fk, target: erdTableId(fk.refSchema, fk.refTable) }))
      .filter(({ target }) => present.has(target))
      .map(({ fk, target }) => ({
        id: `${source}|${fk.name}`,
        name: fk.name,
        sourceTable: source,
        sourceColumns: [...fk.columns],
        targetTable: target,
        targetColumns: [...fk.refColumns],
      }));
  });
}

export function buildErdModel(input: ModelInput): ErdModel {
  const tables = input.tables.map(toErdTable);
  const present = new Set(tables.map((t) => t.id));
  const dropped = input.totalTables - input.tables.length;
  const warnings =
    dropped > 0
      ? [
          `Showing the first ${input.tables.length} of ${input.totalTables} tables. ` +
            'Open the diagram for a single schema, or raise "dataStudio.erd.maxTables", to see the rest.',
        ]
      : [];
  return {
    title: input.title,
    dialect: input.dialect,
    schemas: [...input.schemas],
    tables,
    relations: toRelations(input.tables, present),
    warnings,
  };
}
