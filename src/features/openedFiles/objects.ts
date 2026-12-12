import type { DatabaseAdapter } from '../../adapters/types';
import type { FileObjectEntry } from '../../shared/fileOverviewProtocol';

/** Tables and views of the given schemas, as the page lists them. */
export async function listObjects(adapter: DatabaseAdapter, schemas: readonly string[]): Promise<readonly FileObjectEntry[]> {
  // One after the other: a connection runs one query at a time anyway.
  const found: FileObjectEntry[] = [];
  for (const schema of schemas) {
    const tables = await adapter.listTables(schema);
    found.push(...tables.map(({ name, kind }): FileObjectEntry => ({ id: JSON.stringify([schema, name]), schema, name, kind: kind === 'view' ? 'view' : 'table' })));
  }
  return found;
}

/** The first cell of a one-row query as text; empty when it fails. */
export async function scalarText(adapter: DatabaseAdapter, sql: string): Promise<string> {
  const result = await adapter.query(sql, [], { maxRows: 1 }).catch(() => undefined);
  return String(result?.rows[0]?.[0] ?? '');
}
