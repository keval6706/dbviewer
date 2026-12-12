import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { openInstanceCount } from '../../src/adapters/duckdb/instances';
import { setEngineLocator } from '../../src/duckdb/engine';
import { EngineDeclinedError } from '../../src/duckdb/install/errors';
import { isEngineDeclined } from '../../src/util/errors';
import { useDevEngine } from '../helpers/duckdbEngine';
import { removeFolder } from '../helpers/files';

const dir = mkdtempSync(join(tmpdir(), 'data-studio-declined-'));
afterAll(() => removeFolder(dir));

describe('declining the DuckDB download', () => {
  it('leaves the connection closed with an error callers can ignore, and the next attempt works', async () => {
    const filePath = join(dir, 'a.csv');
    writeFileSync(filePath, 'x\n1\n');
    const adapter = new DuckDbAdapter({ filePath });
    setEngineLocator(async () => {
      throw new EngineDeclinedError();
    });
    const error = await adapter.connect().catch((e: unknown) => e);
    expect(isEngineDeclined(error)).toBe(true);
    expect(isEngineDeclined(new Error('other'))).toBe(false);
    expect([adapter.isAlive(), openInstanceCount()]).toEqual([false, 0]);

    useDevEngine();
    await adapter.connect();
    expect((await adapter.query('SELECT x FROM a', [], { maxRows: 1 })).rows).toEqual([[1]]);
    await adapter.close();
    expect(openInstanceCount()).toBe(0);
  });
});
