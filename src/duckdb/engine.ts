import { createRequire } from 'node:module';
import { setNativeBinding } from './native';

export type DuckDBModule = typeof import('@duckdb/node-api');

/** Finds (or, with the user's consent, downloads) the engine; resolves to the path of `duckdb.node`. */
export type EngineLocator = () => Promise<string>;

let locator: EngineLocator | undefined;
let loading: Promise<DuckDBModule> | undefined;

/** Set once at activation. Tests set one that points into node_modules. */
export function setEngineLocator(next: EngineLocator | undefined): void {
  locator = next;
}

async function load(): Promise<DuckDBModule> {
  if (!locator) {
    throw new Error('DuckDB is not available here.');
  }
  const path = await locator();
  setNativeBinding(createRequire(path)(path));
  return import('@duckdb/node-api');
}

/** The DuckDB API, loading the engine on first use. A failed or declined load can be retried. */
export function getDuckDB(): Promise<DuckDBModule> {
  loading ??= load().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
