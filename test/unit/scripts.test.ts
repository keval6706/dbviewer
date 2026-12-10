import { describe, expect, it } from 'vitest';
import type { QueryOptions } from '../../src/adapters/types';
import { runScript, supportsScriptTransaction, type StatementOutcome } from '../../src/features/scripts/scriptRunner';
import { buildStatements, lineAt, sortScriptFileNames } from '../../src/features/scripts/scriptStatements';
import type { Dialect, QueryResult } from '../../src/shared/types';

/** A fake adapter: statements containing "fail" throw; everything is recorded. */
function fakeAdapter(dialect: Dialect, onQuery?: (sql: string, options: QueryOptions) => void) {
  const seen: string[] = [];
  return {
    seen,
    adapter: {
      dialect,
      query: async (sql: string, _params: unknown, options: QueryOptions): Promise<QueryResult> => {
        seen.push(sql);
        onQuery?.(sql, options);
        if (options.signal?.aborted) throw new Error('cancelled');
        if (sql.includes('fail')) throw new Error(`boom: ${sql}`);
        const select = sql.startsWith('SELECT');
        return { sql, columns: select ? ['x'] : [], rows: select ? [[1], [2]] : [], affectedRows: select ? null : 3, truncated: false, durationMs: 1 };
      },
    },
  };
}

const statuses = (outcomes: readonly StatementOutcome[]) => outcomes.map((o) => o.status);

describe('runScript', () => {
  it('runs every statement and reports counts', async () => {
    const { adapter, seen } = fakeAdapter('sqlite');
    const result = await runScript({ adapter, statements: ['SELECT 1', 'UPDATE t SET a = 1'], options: { stopOnError: true, transaction: false } });
    expect(seen).toEqual(['SELECT 1', 'UPDATE t SET a = 1']);
    expect(result.outcomes.map((o) => [o.status, o.rowCount, o.affectedRows])).toEqual([['ok', 2, null], ['ok', null, 3]]);
    expect(result.summary).toMatchObject({ phase: 'done', succeeded: 2, failed: 0, skipped: 0, committed: null });
  });

  it('stops at the first error by default', async () => {
    const { adapter } = fakeAdapter('sqlite');
    const done: number[] = [];
    const result = await runScript({
      adapter,
      statements: ['SELECT 1', 'fail', 'SELECT 2'],
      options: { stopOnError: true, transaction: false },
      onDone: (index) => done.push(index),
    });
    expect(statuses(result.outcomes)).toEqual(['ok', 'error', 'skipped']);
    expect(result.outcomes[1].error).toContain('boom');
    expect(done).toEqual([0, 1, 2]);
    expect(result.summary.phase).toBe('failed');
  });

  it('continues after errors when asked', async () => {
    const { adapter } = fakeAdapter('postgres');
    const result = await runScript({ adapter, statements: ['fail 1', 'SELECT 2', 'fail 3'], options: { stopOnError: false, transaction: false } });
    expect(statuses(result.outcomes)).toEqual(['error', 'ok', 'error']);
    expect(result.summary).toMatchObject({ phase: 'failed', succeeded: 1, failed: 2 });
  });

  it('commits a successful transaction', async () => {
    const { adapter, seen } = fakeAdapter('mysql');
    const result = await runScript({ adapter, statements: ['UPDATE a', 'UPDATE b'], options: { stopOnError: false, transaction: true } });
    expect(seen).toEqual(['START TRANSACTION', 'UPDATE a', 'UPDATE b', 'COMMIT']);
    expect(result.summary).toMatchObject({ phase: 'done', committed: true });
  });

  it('rolls back and stops on error inside a transaction even when "continue" was asked', async () => {
    const { adapter, seen } = fakeAdapter('postgres');
    const result = await runScript({ adapter, statements: ['UPDATE a', 'fail', 'UPDATE c'], options: { stopOnError: false, transaction: true } });
    expect(seen).toEqual(['BEGIN', 'UPDATE a', 'fail', 'ROLLBACK']);
    expect(statuses(result.outcomes)).toEqual(['ok', 'error', 'skipped']);
    expect(result.summary).toMatchObject({ phase: 'failed', committed: false });
    expect(result.summary.message).toContain('rolled back');
  });

  it('ignores the transaction option on SQLite', async () => {
    const { adapter, seen } = fakeAdapter('sqlite');
    await runScript({ adapter, statements: ['UPDATE a'], options: { stopOnError: true, transaction: true } });
    expect(seen).toEqual(['UPDATE a']);
    expect(supportsScriptTransaction('sqlite')).toBe(false);
  });

  it('stops when the signal is aborted and rolls back without the signal', async () => {
    const abort = new AbortController();
    const rollbackSignals: (AbortSignal | undefined)[] = [];
    const { adapter, seen } = fakeAdapter('postgres', (sql, options) => {
      if (sql === 'UPDATE a') abort.abort();
      if (sql === 'ROLLBACK') rollbackSignals.push(options.signal);
    });
    const result = await runScript({ adapter, statements: ['UPDATE a', 'UPDATE b'], options: { stopOnError: true, transaction: true }, signal: abort.signal });
    expect(seen).toEqual(['BEGIN', 'UPDATE a', 'ROLLBACK']);
    expect(rollbackSignals).toEqual([undefined]);
    expect(statuses(result.outcomes)).toEqual(['error', 'skipped']);
    expect(result.outcomes[0].error).toBe('Stopped.');
    expect(result.summary).toMatchObject({ phase: 'stopped', committed: false });
  });

  it('reports a failed BEGIN without running anything', async () => {
    const { adapter, seen } = fakeAdapter('postgres', (sql) => {
      if (sql === 'BEGIN') throw new Error('no connection');
    });
    const result = await runScript({ adapter, statements: ['UPDATE a'], options: { stopOnError: true, transaction: true } });
    expect(seen).toEqual(['BEGIN']);
    expect(result.summary.phase).toBe('failed');
    expect(result.summary.message).toContain('no connection');
  });

  it('reports a failed COMMIT as a failure', async () => {
    const { adapter } = fakeAdapter('postgres', (sql) => {
      if (sql === 'COMMIT') throw new Error('serialization failure');
    });
    const result = await runScript({ adapter, statements: ['UPDATE a'], options: { stopOnError: true, transaction: true } });
    expect(result.summary).toMatchObject({ phase: 'failed', committed: false });
    expect(result.summary.message).toContain('COMMIT failed: serialization failure');
  });
});

describe('script statements', () => {
  it('splits files into statements with file names and lines', () => {
    const { statements, sources } = buildStatements(
      [
        { name: '1.sql', text: 'SELECT 1;\n\n-- note\nSELECT 2;' },
        { name: '2.sql', text: '\nUPDATE t SET a = 1' },
      ],
      false,
    );
    expect(statements.map((s) => [s.index, s.file, s.line, s.sql, s.status])).toEqual([
      [0, '1.sql', 1, 'SELECT 1', 'pending'],
      [1, '1.sql', 3, '-- note\nSELECT 2', 'pending'],
      [2, '2.sql', 2, 'UPDATE t SET a = 1', 'pending'],
    ]);
    expect(sources.map((s) => s.fileIndex)).toEqual([0, 0, 1]);
  });

  it('counts lines from offsets', () => {
    expect(lineAt('a\nb\nc', 0)).toBe(1);
    expect(lineAt('a\nb\nc', 4)).toBe(3);
  });

  it('sorts .sql files by name with numbers compared by value', () => {
    expect(sortScriptFileNames(['10_b.sql', 'readme.md', '2_a.SQL', '1_z.sql', 'b.sql', 'A.sql'])).toEqual([
      '1_z.sql',
      '2_a.SQL',
      '10_b.sql',
      'A.sql',
      'b.sql',
    ]);
  });
});
