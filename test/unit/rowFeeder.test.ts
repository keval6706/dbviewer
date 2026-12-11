import { describe, expect, it } from 'vitest';
import { RowFeeder } from '../../src/adapters/rowFeeder';
import type { CellValue, RowSink } from '../../src/shared/types';

function flow() {
  const calls: string[] = [];
  return { calls, pause: () => void calls.push('pause'), resume: () => void calls.push('resume') };
}

describe('RowFeeder', () => {
  it('sends the columns once, then rows in order', async () => {
    const seen: unknown[] = [];
    const sink: RowSink = { columns: (c) => void seen.push(c), row: (r) => void seen.push(r) };
    const feeder = new RowFeeder(sink, flow(), () => undefined);
    feeder.row(['a'], [1]);
    feeder.row(['a'], [2]);
    await feeder.finish(['a']);
    expect(seen).toEqual([['a'], [1], [2]]);
    expect(feeder.rows).toBe(2);
  });

  it('sends columns at the end when there were no rows', async () => {
    const seen: unknown[] = [];
    const feeder = new RowFeeder({ columns: (c) => void seen.push(c), row: () => undefined }, flow(), () => undefined);
    await feeder.finish(['x', 'y']);
    expect(seen).toEqual([['x', 'y']]);
  });

  it('pauses while the sink is busy and resumes once it caught up', async () => {
    const control = flow();
    const releases: (() => void)[] = [];
    const sink: RowSink = { columns: () => undefined, row: () => new Promise<void>((resolve) => releases.push(resolve)) };
    const feeder = new RowFeeder(sink, control, () => undefined);
    feeder.row(['a'], [1]);
    feeder.row(['a'], [2]);
    expect(control.calls).toEqual(['pause']);
    releases[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(control.calls).toEqual(['pause']);
    releases[1]();
    await feeder.finish(['a']);
    expect(control.calls).toEqual(['pause', 'resume']);
  });

  it('stops on the first sink failure and rethrows it', async () => {
    let stopped = 0;
    const written: CellValue[] = [];
    const sink: RowSink = {
      columns: () => undefined,
      row: (r) => {
        if (r[0] === 2) throw new Error('disk full');
        written.push(r[0]);
      },
    };
    const feeder = new RowFeeder(sink, flow(), () => void (stopped += 1));
    feeder.row(['a'], [1]);
    feeder.row(['a'], [2]);
    feeder.row(['a'], [3]);
    expect(feeder.failed).toBe(true);
    expect(stopped).toBe(1);
    await expect(feeder.finish(['a'])).rejects.toThrow('disk full');
    expect(written).toEqual([1]);
  });

  it('reports a rejected write', async () => {
    const sink: RowSink = { columns: () => undefined, row: () => Promise.reject(new Error('EIO')) };
    const feeder = new RowFeeder(sink, flow(), () => undefined);
    feeder.row(['a'], [1]);
    await expect(feeder.finish(['a'])).rejects.toThrow('EIO');
  });
});
