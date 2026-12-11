import type { DatabaseAdapter, TableInfo } from '../../adapters/types';
import type { ErdModel } from '../../shared/erdProtocol';
import { buildErdModel, capTables, isDiagramTable, type LoadedTable } from './model';

export interface LoadProgress {
  /** Called after each table; `done` of `total`. */
  readonly report: (done: number, total: number) => void;
  readonly isCancelled: () => boolean;
}

export class LoadCancelled extends Error {
  constructor() {
    super('Loading the ER diagram was cancelled');
  }
}

async function listDiagramTables(adapter: DatabaseAdapter, schemas: readonly string[]): Promise<TableInfo[]> {
  const all: TableInfo[] = [];
  for (const schema of schemas) {
    const tables = await adapter.listTables(schema);
    all.push(...tables.filter(isDiagramTable));
  }
  return all;
}

/**
 * Reads columns and foreign keys of every table in the schemas, at most `maxTables` of them.
 * One adapter runs one statement at a time, so tables are read one after another.
 */
export async function loadErdModel(
  adapter: DatabaseAdapter,
  title: string,
  schemas: readonly string[],
  maxTables: number,
  progress: LoadProgress,
): Promise<ErdModel> {
  const found = await listDiagramTables(adapter, schemas);
  const { kept } = capTables(found, maxTables);
  const loaded: LoadedTable[] = [];
  for (const info of kept) {
    if (progress.isCancelled()) {
      throw new LoadCancelled();
    }
    const ref = { schema: info.schema, name: info.name };
    const columns = await adapter.listColumns(ref);
    const foreignKeys = await adapter.listForeignKeys(ref);
    // Unique keys only refine cardinality in exports; a failure to read them must not stop the diagram.
    const indexes = await adapter.listIndexes(ref).catch(() => []);
    const uniqueKeys = indexes.filter((i) => i.unique || i.primary).map((i) => [...i.columns]);
    loaded.push({ info, columns, foreignKeys, uniqueKeys });
    progress.report(loaded.length, kept.length);
  }
  return buildErdModel({ title, dialect: adapter.dialect, schemas, tables: loaded, totalTables: found.length });
}
