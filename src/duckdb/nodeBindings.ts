import { nativeBinding } from './native';

// Stands in for `@duckdb/node-bindings` in the bundle. Evaluated the first time `@duckdb/node-api`
// is imported, which `engine.ts` does only after the native binding is set.
module.exports = nativeBinding();
