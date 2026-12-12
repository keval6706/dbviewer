// Builds the extension, then runs the e2e suite inside a real VS Code instance.
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { platformLaunchArgs, vscodeExecutable } from './vscode.mjs';

const root = resolve('.');
await esbuild.build({
  entryPoints: ['test/e2e/suite.ts'],
  outfile: 'dist-test/suite.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode', 'mocha', 'cpu-features', './crypto/build/Release/sshcrypto.node'],
  // As in esbuild.mjs: the engine is not part of any bundle.
  alias: { '@duckdb/node-bindings': './src/duckdb/nodeBindings.ts' },
});

// The engine from node_modules, so DuckDB tests run without the download the extension would ask for.
const require = createRequire(import.meta.url);
const bindings = createRequire(require.resolve('@duckdb/node-api')).resolve('@duckdb/node-bindings');
const engine = createRequire(bindings).resolve(`@duckdb/node-bindings-${process.platform}-${process.arch}/duckdb.node`);

const userData = mkdtempSync(join(tmpdir(), 'ds-e2e-'));
const vscodeExecutablePath = await vscodeExecutable();
await runTests({
  vscodeExecutablePath,
  extensionDevelopmentPath: root,
  extensionTestsPath: join(root, 'dist-test/suite.js'),
  extensionTestsEnv: { DATASTUDIO_DUCKDB_ENGINE: engine, DATASTUDIO_E2E_USER_DATA: userData },
  launchArgs: ['--disable-extensions', '--user-data-dir', userData, '--new-window', ...platformLaunchArgs()],
});
