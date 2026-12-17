import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { writeQueryToFile } from '../../src/features/runToFile/writeToFile';
import type { RowSink } from '../../src/shared/types';
import { removeFolder } from '../helpers/files';

const dir = mkdtempSync(join(tmpdir(), 'ds-run-to-file-'));
afterAll(() => removeFolder(dir));

/** An adapter whose query streams two rows and then succeeds or fails. */
function adapter(failure?: Error): DatabaseAdapter {
  return {
    async query(sql: string, _params: unknown, options: { sink: RowSink }) {
      await options.sink.columns(['id']);
      await options.sink.row([1]);
      await options.sink.row([2]);
      if (failure) throw failure;
      return { sql, columns: [], rows: [], affectedRows: 2, truncated: false, durationMs: 1 };
    },
  } as unknown as DatabaseAdapter;
}

const request = (filePath: string) => ({ sql: 'select id', params: [], filePath, format: 'csv' as const, sheetName: 'Result', signal: new AbortController().signal });

describe('writeQueryToFile', () => {
  const target = join(dir, 'out.csv');

  it('keeps an existing file when the query fails, and leaves no temporary file', async () => {
    writeFileSync(target, 'precious\n');
    await expect(writeQueryToFile(adapter(new Error('syntax error')), request(target))).rejects.toThrow('syntax error');
    expect([readFileSync(target, 'utf8'), readdirSync(dir)]).toEqual(['precious\n', ['out.csv']]);
  });

  it('replaces an existing file once the query succeeds', async () => {
    const outcome = await writeQueryToFile(adapter(), request(target));
    expect(outcome.rows).toBe(2);
    expect([readFileSync(target, 'utf8').split(/\r?\n/), readdirSync(dir)]).toEqual([['id', '1', '2', ''], ['out.csv']]);
  });
});
