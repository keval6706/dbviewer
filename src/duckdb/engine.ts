import { createRequire } from 'node:module';
import { errorMessage } from '../util/errors';
import { setNativeBinding } from './native';

export type DuckDBModule = typeof import('@duckdb/node-api');

/** Finds (or, with the user's consent, downloads) the engine; resolves to the path of `duckdb.node`. */
export type EngineLocator = () => Promise<string>;

/** Called when the located engine cannot be loaded. Resolves to the path of a fresh one, or rejects. */
export type EngineRecovery = (error: EngineLoadError) => Promise<string>;

/** The engine is there, but the operating system refused to load it. */
export class EngineLoadError extends Error {
  override readonly name = 'EngineLoadError';
  /** What the operating system said. */
  readonly reason: string;

  constructor(cause: unknown) {
    const reason = errorMessage(cause);
    super(`The DuckDB engine could not be loaded: ${reason}`, { cause });
    this.reason = reason;
  }
}

let locator: EngineLocator | undefined;
let recovery: EngineRecovery | undefined;
let loading: Promise<DuckDBModule> | undefined;
let loaded = false;

/**
 * Set once at activation. Tests set one that points into node_modules. `recover` may offer to install
 * the engine again when it cannot be loaded; without it, the load error goes to the caller.
 */
export function setEngineLocator(next: EngineLocator | undefined, recover?: EngineRecovery): void {
  locator = next;
  recovery = next && recover;
}

function loadBinding(path: string): void {
  let binding: unknown;
  try {
    binding = createRequire(path)(path);
  } catch (error) {
    throw new EngineLoadError(error);
  }
  setNativeBinding(binding);
}

async function load(): Promise<DuckDBModule> {
  if (!locator) {
    throw new Error('DuckDB is not available here.');
  }
  const path = await locator();
  try {
    loadBinding(path);
  } catch (error) {
    if (!recovery || !(error instanceof EngineLoadError)) throw error;
    // One more try only: if the fresh engine fails too, the caller gets that error.
    loadBinding(await recovery(error));
  }
  const api = await import('@duckdb/node-api');
  loaded = true;
  return api;
}

/** The DuckDB API, loading the engine on first use. A failed or declined load can be retried. */
export function getDuckDB(): Promise<DuckDBModule> {
  loading ??= load().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** Whether this window has loaded the engine; it then stays loaded until the window is reloaded. */
export function isDuckDBLoaded(): boolean {
  return loaded;
}
