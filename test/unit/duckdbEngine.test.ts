import { afterAll, describe, expect, it } from 'vitest';
import { getDuckDB, setEngineLocator } from '../../src/duckdb/engine';
import { useDevEngine } from '../helpers/duckdbEngine';

describe('getDuckDB', () => {
  afterAll(() => setEngineLocator(undefined));

  it('fails clearly without an engine, can be retried, and then loads once', async () => {
    await expect(getDuckDB()).rejects.toThrow('DuckDB is not available here.');

    setEngineLocator(() => Promise.reject(new Error('declined')));
    await expect(getDuckDB()).rejects.toThrow('declined');

    useDevEngine();
    const [first, second] = await Promise.all([getDuckDB(), getDuckDB()]);
    expect(first).toBe(second);
    const instance = await first.DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    const reader = await connection.runAndReadAll('select 42 as answer');
    expect(reader.getRowsJson()).toEqual([[42]]);
    connection.closeSync();
    instance.closeSync();
  });
});
