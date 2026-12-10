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
    listDatabases: async () => [],
    listSchemaObjects: async () => ({ routines: [], sequences: [], types: [] }),
    listIndexes: async () => [],
    listForeignKeys: async () => [],
    listConstraints: async () => [],
    listTriggers: async () => [],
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

  it('skips a query that was cancelled while waiting its turn', async () => {
    const log: string[] = [];
    const adapter = new SerializedAdapter(fakeAdapter(log));
    const controller = new AbortController();
    const slow = adapter.query('slow', [], { maxRows: 1 });
    const queued = adapter.query('queued', [], { maxRows: 1, signal: controller.signal });
    // Attach the expectation now: the cancel rejects at once, before the slow query ends.
    const cancelled = expect(queued).rejects.toThrow(/cancelled/);
    controller.abort();
    await slow;
    await cancelled;
    expect(log).toEqual(['start slow', 'end slow']);
  });

  it('rejects a queued query as soon as it is cancelled, without waiting for the queue', async () => {
    const log: string[] = [];
    const adapter = new SerializedAdapter(fakeAdapter(log));
    const controller = new AbortController();
    const slow = adapter.query('slow', [], { maxRows: 1 });
    const queued = adapter.query('queued', [], { maxRows: 1, signal: controller.signal });
    controller.abort();
    const outcome = await Promise.race([queued.then(() => 'ran', () => 'cancelled'), slow.then(() => 'slow finished first')]);
    expect(outcome).toBe('cancelled');
    await slow;
    expect(log).not.toContain('start queued');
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
