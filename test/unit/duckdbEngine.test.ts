import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { EngineLoadError, getDuckDB, getInstalledDuckDB, isDuckDBLoaded, onDuckDBLoaded, setEngineLocator } from '../../src/duckdb/engine';
import { devEnginePath, useDevEngine } from '../helpers/duckdbEngine';

describe('getDuckDB', () => {
  afterAll(() => setEngineLocator(undefined));

  it('fails clearly without an engine, can be retried, and then loads once', async () => {
    await expect(getDuckDB()).rejects.toThrow('DuckDB is not available here.');

    setEngineLocator(() => Promise.reject(new Error('declined')));
    await expect(getDuckDB()).rejects.toThrow('declined');

    const folder = await mkdtemp(join(tmpdir(), 'ds-broken-engine-'));
    try {
      const broken = join(folder, 'duckdb.node');
      await writeFile(broken, 'not a library');
      setEngineLocator(async () => broken);
      await expect(getDuckDB()).rejects.toBeInstanceOf(EngineLoadError);

      const reasons: string[] = [];
      setEngineLocator(async () => broken, async (error) => {
        reasons.push(error.reason);
        return broken;
      });
      await expect(getDuckDB()).rejects.toThrow('The DuckDB engine could not be loaded: ');
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toContain('duckdb.node');
      expect(isDuckDBLoaded()).toBe(false);

      // Opening a file looks for the engine without ever asking, also when it is broken.
      const ask = vi.fn(() => Promise.reject(new Error('asked')));
      setEngineLocator(ask, ask, async () => undefined);
      expect(await getInstalledDuckDB()).toBeUndefined();
      setEngineLocator(ask, ask, async () => broken);
      await expect(getInstalledDuckDB()).rejects.toBeInstanceOf(EngineLoadError);
      expect(ask).not.toHaveBeenCalled();

      const heard = vi.fn();
      onDuckDBLoaded(heard);
      const stopped = vi.fn();
      onDuckDBLoaded(stopped)();

      setEngineLocator(async () => broken, async () => devEnginePath());
      await getDuckDB();
      expect(isDuckDBLoaded()).toBe(true);
      expect([heard.mock.calls.length, stopped.mock.calls.length]).toEqual([1, 0]);
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 10 });
    }

    useDevEngine();
    const [first, second] = await Promise.all([getDuckDB(), getDuckDB()]);
    expect(first).toBe(second);
    expect(await getInstalledDuckDB()).toBe(first);
    const instance = await first.DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    const reader = await connection.runAndReadAll('select 42 as answer');
    expect(reader.getRowsJson()).toEqual([[42]]);
    connection.closeSync();
    instance.closeSync();
  });
});
