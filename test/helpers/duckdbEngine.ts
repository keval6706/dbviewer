import { createRequire } from 'node:module';
import { setEngineLocator } from '../../src/duckdb/engine';

/** Path of `duckdb.node` in node_modules for this platform. */
export function devEnginePath(): string {
  const api = createRequire(__filename).resolve('@duckdb/node-api');
  const bindings = createRequire(api).resolve('@duckdb/node-bindings');
  return createRequire(bindings).resolve(`@duckdb/node-bindings-${process.platform}-${process.arch}/duckdb.node`);
}

/** Makes `getDuckDB()` use the engine installed as a development dependency; nothing is downloaded. */
export function useDevEngine(): void {
  setEngineLocator(async () => devEnginePath());
}
