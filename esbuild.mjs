import * as esbuild from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  minify: production,
  sourcemap: !production,
  logLevel: 'info',
};

const extension = {
  ...common,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // vscode is provided by the host; the ssh2 native add-ons are optional and have JS fallbacks. unzipper (inside
  // exceljs) requires the AWS SDK only to open zip files stored in S3, which Data Studio never does.
  external: ['vscode', 'cpu-features', './crypto/build/Release/sshcrypto.node', '@aws-sdk/client-s3'],
  // DuckDB's native engine is downloaded on first use, so the bundle must not look for it in node_modules.
  alias: { '@duckdb/node-bindings': './src/duckdb/nodeBindings.ts' },
};

const webview = {
  ...common,
  entryPoints: ['webview-ui/main.tsx'],
  outfile: 'dist/webview.js',
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  loader: { '.css': 'css' },
  define: { 'process.env.NODE_ENV': production ? '"production"' : '"development"' },
};

async function copyAssets() {
  if (production) {
    // Start clean so source maps from development builds are not packaged.
    await rm('dist', { recursive: true, force: true });
  }
  await mkdir('dist', { recursive: true });
  await copyFile('node_modules/sql.js/dist/sql-wasm.wasm', 'dist/sql-wasm.wasm');
}

await copyAssets();
if (watch) {
  const contexts = await Promise.all([esbuild.context(extension), esbuild.context(webview)]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
} else {
  await Promise.all([esbuild.build(extension), esbuild.build(webview)]);
}
