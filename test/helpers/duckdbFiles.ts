import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { createDuckDbFile, setExtensionDirectory } from '../../src/adapters/duckdb/instances';
import type { CellValue, QueryResult } from '../../src/shared/types';
import { useDevEngine } from './duckdbEngine';

/** A temporary folder, with the engine from node_modules and extensions kept out of the home folder. */
export function duckDbSandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'data-studio-duckdb-test-'));
  useDevEngine();
  setExtensionDirectory(join(dir, 'extensions'));
  return dir;
}

export async function openAdapter(filePath: string, readOnly = false): Promise<DuckDbAdapter> {
  const adapter = new DuckDbAdapter({ filePath, readOnly });
  await adapter.connect();
  return adapter;
}

/** A new database file with the given statements run on it. */
export async function newDatabase(dir: string, name: string, statements: readonly string[] = []): Promise<DuckDbAdapter> {
  const path = join(dir, name);
  await createDuckDbFile(path);
  const adapter = await openAdapter(path);
  for (const sql of statements) await run(adapter, sql);
  return adapter;
}

export function run(adapter: DuckDbAdapter, sql: string, params: readonly CellValue[] = [], maxRows = 1000): Promise<QueryResult> {
  return adapter.query(sql, params, { maxRows });
}

export async function rows(adapter: DuckDbAdapter, sql: string, params: readonly CellValue[] = []): Promise<QueryResult['rows']> {
  return (await run(adapter, sql, params)).rows;
}
