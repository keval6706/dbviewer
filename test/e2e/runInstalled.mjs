// Runs the e2e suite against the packaged .vsix, installed into a throwaway VS Code profile,
// so the test exercises exactly what the team installs (minified bundle, packaged files only).
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { codeCli, platformLaunchArgs, vscodeExecutable, runTestsAndExit } from './vscode.mjs';

const root = resolve('.');
// The packaged file is named after package.json's name and version.
const { name, publisher, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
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
  external: ['vscode', 'mocha', 'cpu-features', './crypto/build/Release/sshcrypto.node', '@aws-sdk/client-s3'],
  // As in esbuild.mjs: the engine is not part of any bundle.
  alias: { '@duckdb/node-bindings': './src/duckdb/nodeBindings.ts' },
});

const sandbox = mkdtempSync(join(tmpdir(), 'ds-installed-'));
const installDir = join(sandbox, 'installed');
execFileSync(cli, [...cliArgs, '--extensions-dir', installDir, '--install-extension', vsix, '--force'], { stdio: 'inherit' });

// The extension hands its test API only to VS Code's test mode, and an installed extension never runs in
// it. So the folder VS Code just installed (exactly the packaged files) is loaded as the development
// extension, with an empty extensions folder so it is not loaded twice.
const installed = readdirSync(installDir).filter((entry) => entry.toLowerCase().startsWith(`${publisher}.${name}-`.toLowerCase()));
if (installed.length !== 1) throw new Error(`expected one installed copy of the extension in ${installDir}, found: ${installed.join(', ') || 'none'}`);
const extensionsDir = join(sandbox, 'extensions');
mkdirSync(extensionsDir);

await runTestsAndExit({
  vscodeExecutablePath,
  extensionDevelopmentPath: join(installDir, installed[0]),
  extensionTestsPath: join(root, 'dist-test/suite.js'),
  // The DuckDB tests skip themselves without this variable, as they did when the suite ran outside test
  // mode, so this run needs no engine download.
  extensionTestsEnv: { DATASTUDIO_DUCKDB_ENGINE: undefined, DATASTUDIO_E2E_USER_DATA: join(sandbox, 'user') },
  launchArgs: ['--extensions-dir', extensionsDir, '--user-data-dir', join(sandbox, 'user'), '--new-window', ...platformLaunchArgs()],
});
