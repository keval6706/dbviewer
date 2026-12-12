/** Path of `duckdb.node` for tests that run inside VS Code, so they never download it. */
const TEST_ENGINE_VARIABLE = 'DATASTUDIO_DUCKDB_ENGINE';

/** The engine named by the environment, but only when VS Code runs the extension's tests. */
export function testEnginePath(isTest: boolean, env: Readonly<Record<string, string | undefined>>): string | undefined {
  return isTest ? env[TEST_ENGINE_VARIABLE] || undefined : undefined;
}
