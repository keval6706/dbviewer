import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineIntegrityError } from '../../src/duckdb/install/errors';
import { diskUsage, findEngine, installEngine, removeEngines, tidyEngines } from '../../src/duckdb/install/store';
import { archiveOf, ENGINE_ENTRIES, engineArchive, releaseOf, tar, type FakeEntry } from './helpers/engineArchive';

describe('engine store', () => {
  let parent: string;
  let root: string;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'ds-engine-'));
    root = join(parent, 'duckdb');
  });
  afterEach(() => rm(parent, { recursive: true, force: true }));

  const archive = engineArchive();
  const release = releaseOf(archive);
  const folder = () => join(root, '1.0.0', 'darwin-arm64');
  const install = (bytes: Buffer, changes = {}) => installEngine(root, releaseOf(bytes, changes), bytes);
  /** Nothing installed and no temporary files. */
  const expectClean = async () => {
    expect((await readdir(root)).filter((name) => name.startsWith('.tmp-'))).toEqual([]);
    expect(existsSync(folder())).toBe(false);
    expect((await readdir(parent)).sort()).toEqual(['duckdb']);
  };

  it('installs the expected files only, and finds them again', async () => {
    expect(await findEngine(root, release)).toBeUndefined();
    const path = await installEngine(root, release, archive);
    expect(path).toBe(join(folder(), 'duckdb.node'));
    expect(await readFile(path, 'utf8')).toBe('binding');
    expect((await readdir(folder())).sort()).toEqual(['LICENSE', 'duckdb.node', 'install.json', 'libduckdb.dylib', 'package.json']);
    expect(await findEngine(root, release)).toBe(path);
    expect(await readdir(root)).toEqual(['1.0.0']);
    expect(await diskUsage(root)).toBeGreaterThan(0);
  });

  it('refuses an archive with another checksum before touching the disk', async () => {
    const changed = Buffer.from(archive);
    changed[changed.length - 1] ^= 1;
    await expect(installEngine(root, release, changed)).rejects.toBeInstanceOf(EngineIntegrityError);
    expect(existsSync(root)).toBe(false);
  });

  it('ignores traversal, absolute, nested, prefixed, linked and unknown entries', async () => {
    const hostile: readonly FakeEntry[] = [
      { name: '../../escaped', body: 'x' },
      { name: 'package/../../../escaped', body: 'x' },
      { name: '/tmp/ds-engine-escaped', body: 'x' },
      { name: 'package/sub/duckdb.node', body: 'x' },
      { name: 'package/duckdb.node', prefix: '../..', body: 'x' },
      { name: 'duckdb.node', body: 'x' },
      { name: 'package/LICENSE', type: '2', link: '/etc/passwd' },
      { name: 'package/package.json', type: '1', link: 'package/LICENSE' },
      { name: 'package', type: '5' },
      { name: 'package/postinstall.js', body: 'x' },
    ];
    const required = ENGINE_ENTRIES.filter(({ name }) => /duckdb\.(node|dylib)$/.test(name));
    await install(archiveOf([...hostile, ...required]));
    expect((await readdir(folder())).sort()).toEqual(['duckdb.node', 'install.json', 'libduckdb.dylib']);
    expect((await readdir(parent)).sort()).toEqual(['duckdb']);
    expect(existsSync('/tmp/ds-engine-escaped')).toBe(false);
  });

  it.each<[string, Buffer, string]>([
    ['a link in place of the engine', archiveOf([{ name: 'package/duckdb.node', type: '2', link: '/etc/passwd' }, ENGINE_ENTRIES[0]]), 'does not contain duckdb.node'],
    ['a missing library', archiveOf([{ name: 'package/duckdb.node', body: 'x' }]), 'does not contain libduckdb.dylib'],
    ['a file that appears twice', archiveOf([...ENGINE_ENTRIES, ENGINE_ENTRIES[0]]), 'contains libduckdb.dylib twice'],
    ['more data than expected', archiveOf([{ name: 'package/filler', body: 'x'.repeat(100_000) }, ...ENGINE_ENTRIES]), 'larger than expected'],
    ['an entry larger than the archive', archiveOf([{ name: 'package/duckdb.node', body: 'x', size: 60_000 }]), 'damaged'],
    ['an archive cut short', gzipSync(tar(ENGINE_ENTRIES).subarray(0, 700)), 'damaged'],
    ['a file that is not gzip', Buffer.from('not an archive'), 'damaged'],
    ['a file that is not tar', gzipSync(Buffer.alloc(2048, 'x')), 'damaged'],
  ])('refuses %s and leaves nothing behind', async (_name, bytes, message) => {
    await expect(install(bytes)).rejects.toThrow(message);
    await expectClean();
  });

  it('lets concurrent installs end with one complete engine', async () => {
    const paths = await Promise.all(Array.from({ length: 8 }, () => installEngine(root, release, archive)));
    expect(new Set(paths)).toEqual(new Set([join(folder(), 'duckdb.node')]));
    expect(await findEngine(root, release)).toBe(paths[0]);
    expect(await readdir(root)).toEqual(['1.0.0']);
  });

  it('does not count a half-installed engine, and replaces it', async () => {
    await mkdir(folder(), { recursive: true });
    await writeFile(join(folder(), 'duckdb.node'), 'half');
    expect(await findEngine(root, release)).toBeUndefined();
    expect(await readFile(await installEngine(root, release, archive), 'utf8')).toBe('binding');

    await writeFile(join(folder(), 'libduckdb.dylib'), 'cut');
    expect(await findEngine(root, release)).toBeUndefined();
    expect(await findEngine(root, { ...release, integrity: 'sha512-other' })).toBeUndefined();
  });

  it('keeps an engine that is already there unless told to replace it', async () => {
    const path = await installEngine(root, release, archive);
    await writeFile(path, 'BINDING');
    await installEngine(root, release, archive);
    expect(await readFile(path, 'utf8')).toBe('BINDING');
    await installEngine(root, release, archive, { replace: true });
    expect(await readFile(path, 'utf8')).toBe('binding');
  });

  it('tidies older versions, half-removed engines and stale temporary folders', async () => {
    await installEngine(root, releaseOf(archive, { version: '0.9.0' }), archive);
    const path = await installEngine(root, release, archive);
    await mkdir(join(root, '1.0.0', 'darwin-x64'));
    await mkdir(join(root, '.tmp-stale'));
    await utimes(join(root, '.tmp-stale'), new Date(0), new Date(0));
    expect(await tidyEngines(root, '1.0.0')).toBe(true);
    expect(await readdir(root)).toEqual(['1.0.0']);
    expect(await readdir(join(root, '1.0.0'))).toEqual(['darwin-arm64']);
    expect(existsSync(path)).toBe(true);

    await mkdir(join(root, '.tmp-other-window'));
    expect(await tidyEngines(root, '1.0.0')).toBe(false);
    expect(existsSync(join(root, '.tmp-other-window'))).toBe(true);
  });

  it('removes every engine, and does nothing when there is none', async () => {
    expect(await removeEngines(root, '1.0.0')).toBe(true);
    await installEngine(root, releaseOf(archive, { version: '0.9.0' }), archive);
    await installEngine(root, release, archive);
    expect(await removeEngines(root, '1.0.0')).toBe(true);
    expect(await findEngine(root, release)).toBeUndefined();
    expect(await diskUsage(root)).toBe(0);
  });
});
