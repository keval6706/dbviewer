/**
 * Holds DuckDB's native binding so the bundled `@duckdb/node-api` can use one that is loaded at
 * runtime from the downloaded engine, not from node_modules. esbuild aliases
 * `@duckdb/node-bindings` to `nodeBindings.ts`, which reads it from here.
 */
let binding: unknown;

export function setNativeBinding(value: unknown): void {
  binding = value;
}

export function nativeBinding(): unknown {
  if (!binding) {
    throw new Error('The DuckDB engine has not been loaded yet.');
  }
  return binding;
}
