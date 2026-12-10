// Runs the e2e suite against the packaged .vsix, installed into a throwaway VS Code profile,
// so the test exercises exactly what the team installs (minified bundle, packaged files only).
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve('.');
const vsix = join(root, 'data-studio-0.1.0.vsix');
const vscodeExecutablePath = process.env.VSCODE_PATH || '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const cli = process.env.VSCODE_CLI || 'code';

await esbuild.build({
  entryPoints: ['test/e2e/suite.ts'],
  outfile: 'dist-test/suite.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode', 'mocha', 'cpu-features', './crypto/build/Release/sshcrypto.node'],
});

const sandbox = mkdtempSync(join(tmpdir(), 'ds-installed-'));
const extensionsDir = join(sandbox, 'extensions');
execFileSync(cli, ['--extensions-dir', extensionsDir, '--install-extension', vsix, '--force'], { stdio: 'inherit' });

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
  launchArgs: ['--extensions-dir', extensionsDir, '--user-data-dir', join(sandbox, 'user'), '--new-window'],
});
