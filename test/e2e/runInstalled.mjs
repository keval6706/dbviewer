// Runs the e2e suite against the packaged .vsix, installed into a throwaway VS Code profile,
// so the test exercises exactly what the team installs (minified bundle, packaged files only).
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { codeCli, platformLaunchArgs, vscodeExecutable } from './vscode.mjs';

const root = resolve('.');
// The packaged file is named after package.json's name and version.
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const vsix = join(root, `${name}-${version}.vsix`);
const vscodeExecutablePath = await vscodeExecutable();
const [cli, ...cliArgs] = codeCli(vscodeExecutablePath);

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

const sandbox = mkdtempSync(join(tmpdir(), 'ds-installed-'));
const extensionsDir = join(sandbox, 'extensions');
execFileSync(cli, [...cliArgs, '--extensions-dir', extensionsDir, '--install-extension', vsix, '--force'], { stdio: 'inherit' });

// The test runner needs a development extension; this empty one contributes nothing.
const stub = join(sandbox, 'stub');
mkdirSync(stub);
writeFileSync(
  join(stub, 'package.json'),
  JSON.stringify({ name: 'ds-test-stub', publisher: 'internal', version: '0.0.0', engines: { vscode: '^1.90.0' } }),
);

await runTests({
  vscodeExecutablePath,
  extensionDevelopmentPath: stub,
  extensionTestsPath: join(root, 'dist-test/suite.js'),
  // Outside VS Code's test mode the installed extension ignores this variable and would ask to download
  // DuckDB, so the DuckDB tests must see it unset and skip themselves.
  extensionTestsEnv: { DATASTUDIO_DUCKDB_ENGINE: undefined, DATASTUDIO_E2E_USER_DATA: join(sandbox, 'user') },
  launchArgs: ['--extensions-dir', extensionsDir, '--user-data-dir', join(sandbox, 'user'), '--new-window', ...platformLaunchArgs()],
});
