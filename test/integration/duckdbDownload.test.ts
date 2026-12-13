/**
 * Downloads the real engine for this platform and uses it. Needs the network, so it runs only when
 * DATASTUDIO_TEST_DUCKDB_DOWNLOAD=1 is set, which CI does on macOS, Windows and Linux.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { setExtensionDirectory } from '../../src/adapters/duckdb/instances';
import { getDuckDB, getInstalledDuckDB, setEngineLocator } from '../../src/duckdb/engine';
import { createInstaller } from '../../src/duckdb/install/installer';
import { engineRelease } from '../../src/duckdb/install/release';
import { newDatabase, openAdapter, rows, run } from '../helpers/duckdbFiles';

const enabled = process.env.DATASTUDIO_TEST_DUCKDB_DOWNLOAD === '1';

describe.runIf(enabled)('the DuckDB engine from the npm registry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'data-studio-download-test-'));
  afterAll(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows keeps a loaded library until the process ends.
    }
  });

  it('is downloaded, verified, installed, loaded and reads Parquet', async () => {
    let questions = 0;
    const installer = createInstaller({
      root: join(dir, 'duckdb'),
      release: engineRelease,
      ui: {
        ask: async () => {
          questions += 1;
          return 'download';
        },
        pickArchive: async () => undefined,
        withProgress: (task) => task(() => undefined, new AbortController().signal),
      },
      cleanup: { get: () => false, set: async () => undefined },
    });
    setExtensionDirectory(join(dir, 'extensions'));
    setEngineLocator(installer.locate, undefined, installer.installed);

    expect(await getInstalledDuckDB()).toBeUndefined();
    expect(questions).toBe(0);
    await getDuckDB();
    expect(questions).toBe(1);
    const path = await installer.installed();
    expect(path?.startsWith(dir)).toBe(true);
    expect(await installer.usage()).toBeGreaterThan(10_000_000);

    const db = await newDatabase(dir, 'made.duckdb');
    const file = join(dir, 'made.parquet');
    await run(db, `COPY (SELECT range AS n FROM range(1000)) TO '${file}' (FORMAT parquet)`);
    expect(await rows(db, "SELECT ltrim(version(), 'v')")).toEqual([[engineRelease().version.split('-')[0]]]);
    await db.close();
    const parquet = await openAdapter(file);
    expect(await rows(parquet, 'SELECT count(*), sum(n) FROM made')).toEqual([[1000, 499_500]]);
    await parquet.close();
  }, 180_000);
});
