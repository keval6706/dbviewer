import { describe, expect, it } from 'vitest';
import { SerializedAdapter } from '../../src/adapters/serialized';
import type { DatabaseAdapter } from '../../src/adapters/types';

function fakeAdapter(log: string[]): DatabaseAdapter {
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    dialect: 'postgres',
    connect: async () => undefined,
    close: async () => undefined,
    isAlive: () => true,
    listSchemas: async () => [],
    listTables: async () => [],
    listColumns: async () => [],
    query: async (sql) => {
      log.push(`start ${sql}`);
      await delay(sql === 'slow' ? 30 : 1);
      if (sql === 'fail') throw new Error('boom');
      log.push(`end ${sql}`);
      return { sql, columns: [], rows: [], affectedRows: 0, truncated: false, durationMs: 0 };
    },
    executeInTransaction: async () => {
      log.push('start tx');
      await delay(20);
      log.push('end tx');
      return 1;
    },
  };
}

describe('SerializedAdapter', () => {
  it('never lets a query run inside another operation', async () => {
    const log: string[] = [];
    const adapter = new SerializedAdapter(fakeAdapter(log));
    await Promise.all([
      adapter.executeInTransaction([]),
      adapter.query('a', [], { maxRows: 1 }),
      adapter.query('slow', [], { maxRows: 1 }),
      adapter.query('b', [], { maxRows: 1 }),
    ]);
    expect(log).toEqual(['start tx', 'end tx', 'start a', 'end a', 'start slow', 'end slow', 'start b', 'end b']);
  });

  it('keeps going after a failure', async () => {
    const log: string[] = [];
    const adapter = new SerializedAdapter(fakeAdapter(log));
    const failed = adapter.query('fail', [], { maxRows: 1 });
    const next = adapter.query('after', [], { maxRows: 1 });
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toMatchObject({ sql: 'after' });
  });
});
