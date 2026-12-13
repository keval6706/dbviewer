// Regenerates src/duckdb/install/manifest.json, the list of DuckDB engines the extension may download,
// for the version of @duckdb/node-api in package.json:
//
//   node scripts/update-duckdb-manifest.mjs
//
// Every engine is downloaded once (about 200 MB in total, nothing is kept) to check it against the
// registry's SHA-512 and to record its exact size. Review the diff before committing it: the hashes in
// this file are what the extension trusts.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const REGISTRY = 'https://registry.npmjs.org';
const API = '@duckdb/node-api';
const BINDINGS = '@duckdb/node-bindings';
const MANIFEST = new URL('../src/duckdb/install/manifest.json', import.meta.url);
const PLATFORMS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64',
  'linux-x64-musl',
  'linux-arm64-musl',
  'win32-x64',
  'win32-arm64',
];

async function packument(name, version) {
  const response = await fetch(`${REGISTRY}/${name.replaceAll('/', '%2f')}/${version}`);
  if (!response.ok) throw new Error(`${name}@${version}: the registry answered ${response.status}`);
  return response.json();
}

function exactVersion(name, version) {
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version ?? '')) {
    throw new Error(`${name} must be pinned to an exact version, found "${version}"`);
  }
  return version;
}

/** Downloads a tarball, checks it against `integrity` and returns its size in bytes. */
async function verifiedSize(url, integrity) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: the registry answered ${response.status}`);
  const hash = createHash('sha512');
  let size = 0;
  for await (const chunk of response.body) {
    hash.update(chunk);
    size += chunk.length;
  }
  if (`sha512-${hash.digest('base64')}` !== integrity) throw new Error(`${url} does not match its published SHA-512`);
  return size;
}

async function platformEntry(platform, version) {
  const name = `${BINDINGS}-${platform}`;
  const { dist } = await packument(name, version);
  if (!dist.tarball.startsWith(`${REGISTRY}/`)) throw new Error(`${name}: unexpected tarball address ${dist.tarball}`);
  if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(dist.integrity)) throw new Error(`${name}: no SHA-512 integrity`);
  const size = await verifiedSize(dist.tarball, dist.integrity);
  process.stdout.write(`${platform}: ${(size / 1e6).toFixed(1)} MB, ${(dist.unpackedSize / 1e6).toFixed(1)} MB unpacked\n`);
  return { url: dist.tarball, integrity: dist.integrity, size, unpackedSize: dist.unpackedSize };
}

const { devDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const version = exactVersion(API, devDependencies[API]);
const bindings = exactVersion(BINDINGS, (await packument(API, version)).dependencies?.[BINDINGS]);
const { optionalDependencies = {} } = await packument(BINDINGS, bindings);

const platforms = {};
for (const platform of PLATFORMS) {
  const name = `${BINDINGS}-${platform}`;
  platforms[platform] = await platformEntry(platform, exactVersion(name, optionalDependencies[name]));
}
await writeFile(MANIFEST, `${JSON.stringify({ version, platforms }, null, 2)}\n`);
