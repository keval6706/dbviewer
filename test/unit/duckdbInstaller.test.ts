import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineDeclinedError } from '../../src/duckdb/install/errors';
import { createInstaller, type InstallChoice, type InstallerOptions, type InstallerUi } from '../../src/duckdb/install/installer';
import { findEngine, installEngine } from '../../src/duckdb/install/store';
import { engineArchive, releaseOf } from './helpers/engineArchive';

describe('engine installer', () => {
  const archive = engineArchive();
  const release = releaseOf(archive);
  let parent: string;
  let root: string;
  let pending: boolean;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'ds-installer-'));
    root = join(parent, 'duckdb');
    pending = false;
  });
  afterEach(() => rm(parent, { recursive: true, force: true }));

  /** A UI that gives these answers in turn, and records what it was asked. */
  function setup(answers: readonly (InstallChoice | undefined)[], options: Partial<InstallerOptions> & { file?: string } = {}) {
    const asked: (string | undefined)[] = [];
    const reports: string[] = [];
    const urls: string[] = [];
    const controller = new AbortController();
    const ui: InstallerUi = {
      ask: async (_release, loadError) => answers[asked.push(loadError) - 1],
      pickArchive: async () => options.file,
      withProgress: (task) => task((message) => reports.push(message), controller.signal),
    };
    const installer = createInstaller({
      root,
      release: () => release,
      ui,
      cleanup: { get: () => pending, set: async (value) => { pending = value; } },
      download: async (url) => {
        urls.push(url);
        return archive;
      },
      ...options,
    });
    return { installer, asked, reports, urls, controller };
  }

  it('asks, downloads and installs once, then reuses the engine without asking', async () => {
    const { installer, asked, reports, urls } = setup(['download']);
    const [first, second] = await Promise.all([installer.locate(), installer.locate()]);
    expect(first).toBe(await findEngine(root, release));
    expect(second).toBe(first);
    expect(await installer.locate()).toBe(first);
    expect(await installer.installed()).toBe(first);
    expect(asked).toEqual([undefined]);
    expect(urls).toEqual([release.url]);
    expect(reports).toEqual(['0 of 0 MB', 'Checking and installing…']);
  });

  it('downloads nothing without consent, and asks again next time', async () => {
    const { installer, asked, urls } = setup([undefined, 'download']);
    await expect(installer.locate()).rejects.toBeInstanceOf(EngineDeclinedError);
    expect(urls).toEqual([]);
    expect(await readdir(parent)).toEqual([]);
    await installer.locate();
    expect(asked).toHaveLength(2);
  });

  it('explains a failed download and can be retried', async () => {
    let attempts = 0;
    const { installer } = setup(['download', 'download'], {
      download: async () => {
        if (++attempts === 1) throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org');
        return archive;
      },
    });
    await expect(installer.locate()).rejects.toThrow(
      'DuckDB could not be downloaded from registry.npmjs.org: getaddrinfo ENOTFOUND registry.npmjs.org. Check your connection',
    );
    expect(await installer.locate()).toContain('duckdb.node');
  });

  it('treats a cancelled download as declined', async () => {
    const { installer, controller } = setup(['download'], {
      download: async (_url, { signal }) => {
        controller.abort(new EngineDeclinedError());
        signal?.throwIfAborted();
        return archive;
      },
    });
    await expect(installer.locate()).rejects.toBeInstanceOf(EngineDeclinedError);
  });

  it('discards a download with the wrong checksum', async () => {
    const { installer } = setup(['download'], { download: async () => Buffer.alloc(archive.length) });
    await expect(installer.locate()).rejects.toThrow('does not match the SHA-512 checksum');
    expect(await installer.installed()).toBeUndefined();
    expect(await readdir(parent)).toEqual([]);
  });

  it('installs from a file with the same check, and names the right file otherwise', async () => {
    const file = join(parent, 'engine.tgz');
    const { installer, urls } = setup(['file', 'file', 'file'], { file });
    await writeFile(file, 'something else');
    await expect(installer.locate()).rejects.toThrow('Choose engine-1.0.0.tgz, from https://registry.npmjs.org/');
    await writeFile(file, Buffer.alloc(archive.length));
    await expect(installer.locate()).rejects.toThrow('is not the DuckDB engine Data Studio needs');
    await writeFile(file, archive);
    expect(await installer.locate()).toContain('duckdb.node');
    expect(urls).toEqual([]);
    await expect(setup(['file'], { root: join(parent, 'other') }).installer.locate()).rejects.toBeInstanceOf(EngineDeclinedError);
  });

  it('uses an engine another window installed while the question was open', async () => {
    const { installer, urls } = setup([], {
      ui: {
        ask: async () => {
          await installEngine(root, release, archive);
          return 'download';
        },
        pickArchive: async () => undefined,
        withProgress: () => Promise.reject(new Error('must not download')),
      },
    });
    expect(await installer.locate()).toContain('duckdb.node');
    expect(urls).toEqual([]);
  });

  it('offers to install a broken engine again, showing the system error', async () => {
    const path = await installEngine(root, release, archive);
    await writeFile(path, 'BROKEN!');
    const { installer, asked, urls } = setup(['download', undefined]);
    expect(await installer.reinstall('dlopen failed')).toBe(path);
    expect(asked).toEqual(['dlopen failed']);
    expect(urls).toHaveLength(1);
    await expect(installer.reinstall('again')).rejects.toBeInstanceOf(EngineDeclinedError);
    expect(await installer.installed()).toBe(path);
  });

  it('removes the engine, and finishes later only when something was left', async () => {
    const { installer } = setup(['download']);
    await installer.locate();
    expect(await installer.usage()).toBeGreaterThan(0);
    expect(await installer.remove()).toBe('removed');
    expect(pending).toBe(false);
    expect(await installer.usage()).toBe(0);

    await writeFile(join(root, 'left-by-an-older-version'), 'x');
    await installer.finishCleanup();
    expect(await readdir(root)).toContain('left-by-an-older-version');
    pending = true;
    await installer.finishCleanup();
    expect(await readdir(root)).not.toContain('left-by-an-older-version');
    expect(pending).toBe(false);
  });

  it('remembers to finish a removal that had to leave files behind', async () => {
    const { installer } = setup(['download']);
    await installer.locate();
    // Another window's recent temporary folder stands in for a DLL that Windows will not delete.
    await mkdir(join(root, '.tmp-in-use'));
    expect(await installer.remove()).toBe('later');
    expect(pending).toBe(true);
    expect(await installer.installed()).toBeUndefined();
    await rm(join(root, '.tmp-in-use'), { recursive: true });
    await installer.finishCleanup();
    expect(pending).toBe(false);
  });

  it('does not remove the engine while it is being installed', async () => {
    let finish: (bytes: Buffer) => void = () => undefined;
    const { installer } = setup(['download'], { download: () => new Promise((resolve) => { finish = resolve; }) });
    const installing = installer.locate();
    await expect(installer.remove()).rejects.toThrow('is being installed');
    await expect.poll(() => { finish(archive); return installer.installed(); }).toBeDefined();
    await installing;
  });

  it('passes on that the system is not supported, without asking', async () => {
    const { installer, asked } = setup(['download'], { release: () => { throw new Error('not available for this system'); } });
    await expect(installer.locate()).rejects.toThrow('not available for this system');
    expect(asked).toEqual([]);
  });
});
