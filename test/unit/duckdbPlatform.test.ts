import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import manifest from '../../src/duckdb/install/manifest.json';
import { isMusl, platformKey, type LibcReport } from '../../src/duckdb/install/platform';
import { archiveName, engineRelease, megabytes } from '../../src/duckdb/install/release';
import { testEnginePath } from '../../src/duckdb/install/testEngine';

const GLIBC: LibcReport = { header: { glibcVersionRuntime: '2.39' }, sharedObjects: ['/lib/x86_64-linux-gnu/libc.so.6'] };
const MUSL: LibcReport = { header: {}, sharedObjects: ['/usr/lib/libstdc++.so.6', '/lib/ld-musl-x86_64.so.1'] };
const host = (platform: string, arch: string, report?: LibcReport) => ({ platform, arch, report: () => report });

describe('engine manifest', () => {
  it('is for the version of @duckdb/node-api in package.json', () => {
    const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> };
    expect(manifest.version, 'run: node scripts/update-duckdb-manifest.mjs').toBe(devDependencies['@duckdb/node-api']);
  });

  it('lists a verified npm registry archive for every platform', () => {
    expect(Object.keys(manifest.platforms).sort()).toEqual([
      'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-arm64-musl', 'linux-x64', 'linux-x64-musl', 'win32-arm64', 'win32-x64',
    ]);
    for (const [platform, entry] of Object.entries(manifest.platforms)) {
      expect(entry.url).toBe(
        `https://registry.npmjs.org/@duckdb/node-bindings-${platform}/-/node-bindings-${platform}-${manifest.version}.tgz`,
      );
      expect(entry.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
      expect(entry.size).toBeGreaterThan(1e6);
      expect(entry.unpackedSize).toBeGreaterThan(entry.size);
    }
  });
});

describe('platform detection', () => {
  it('tells musl from glibc by the Node report, and assumes glibc when it says nothing', () => {
    expect(isMusl(GLIBC)).toBe(false);
    expect(isMusl(MUSL)).toBe(true);
    expect(isMusl({ header: {}, sharedObjects: [] })).toBe(false);
    expect(isMusl(undefined)).toBe(false);
  });

  it('builds the manifest key, reading the report only on Linux', () => {
    expect(platformKey(host('linux', 'x64', GLIBC))).toBe('linux-x64');
    expect(platformKey(host('linux', 'arm64', MUSL))).toBe('linux-arm64-musl');
    const report = () => { throw new Error('must not be read'); };
    expect(platformKey({ platform: 'win32', arch: 'x64', report })).toBe('win32-x64');
    expect(platformKey()).toMatch(new RegExp(`^${process.platform}-${process.arch}`));
  });

  it('picks the release and its files, and refuses other systems by name', () => {
    const windows = engineRelease(host('win32', 'arm64'));
    expect(windows.requiredFiles).toEqual(['duckdb.node', 'duckdb.dll']);
    expect(archiveName(windows)).toBe(`node-bindings-win32-arm64-${manifest.version}.tgz`);
    expect(engineRelease(host('linux', 'x64', MUSL)).requiredFiles).toContain('libduckdb.so');
    expect(engineRelease(host('darwin', 'x64')).requiredFiles).toContain('libduckdb.dylib');
    expect(() => engineRelease(host('linux', 'ia32', GLIBC))).toThrow(/not available for this system \(linux-ia32\)/);
    expect(() => engineRelease(host('freebsd', 'x64'))).toThrow(/freebsd-x64/);
    expect(megabytes(19_779_503)).toBe('20 MB');
  });
});

describe('testEnginePath', () => {
  it('honours the variable only in VS Code test runs', () => {
    const env = { DATASTUDIO_DUCKDB_ENGINE: '/engine/duckdb.node' };
    expect(testEnginePath(true, env)).toBe('/engine/duckdb.node');
    expect(testEnginePath(false, env)).toBeUndefined();
    expect(testEnginePath(true, { DATASTUDIO_DUCKDB_ENGINE: '' })).toBeUndefined();
  });
});
