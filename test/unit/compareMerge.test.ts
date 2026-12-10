import { describe, expect, it } from 'vitest';
import { arrayCursor, changedColumns, mergeDiff, type DiffLayout, type Row } from '../../src/features/compare/merge';

const layout: DiffLayout = { keyKinds: ['numeric'], valueKinds: ['text', 'numeric'] };

describe('mergeDiff', () => {
  it('classifies added, removed, changed and same rows', async () => {
    const source: Row[] = [[1, 'a', 10], [2, 'b', 20], [4, 'd', 40], [5, 'e', 50]];
    const target: Row[] = [[1, 'a', '10'], [2, 'B', 20], [3, 'c', 30], [5, 'e', 51]];
    const diff = await mergeDiff(arrayCursor(source), arrayCursor(target), layout);
    expect(diff.added).toEqual([[4, 'd', 40]]);
    expect(diff.removed).toEqual([[3, 'c', 30]]);
    expect(diff.changed).toEqual([
      { source: [2, 'b', 20], target: [2, 'B', 20], changed: [0] },
      { source: [5, 'e', 50], target: [5, 'e', 51], changed: [1] },
    ]);
    expect(diff.same).toBe(1);
    expect(diff.sourceRows).toBe(4);
    expect(diff.targetRows).toBe(4);
    expect(diff.truncated).toBe(false);
    expect(diff.lastKey).toEqual([5]);
  });

  it('handles empty sides', async () => {
    const rows: Row[] = [[1, 'a', 1], [2, 'b', 2]];
    const onlySource = await mergeDiff(arrayCursor(rows), arrayCursor([]), layout);
    expect(onlySource.added).toHaveLength(2);
    expect(onlySource.removed).toHaveLength(0);
    const onlyTarget = await mergeDiff(arrayCursor([]), arrayCursor(rows), layout);
    expect(onlyTarget.removed).toHaveLength(2);
    const none = await mergeDiff(arrayCursor([]), arrayCursor([]), layout);
    expect(none.same).toBe(0);
    expect(none.lastKey).toBeNull();
  });

  it('matches composite keys', async () => {
    const composite: DiffLayout = { keyKinds: ['text', 'numeric'], valueKinds: ['text'] };
    const source: Row[] = [['a', 1, 'x'], ['a', 2, 'y'], ['b', 1, 'z']];
    const target: Row[] = [['a', 2, 'y'], ['a', 10, 'q'], ['b', 1, 'Z']];
    const diff = await mergeDiff(arrayCursor(source), arrayCursor(target), composite);
    expect(diff.added).toEqual([['a', 1, 'x']]);
    expect(diff.removed).toEqual([['a', 10, 'q']]);
    expect(diff.changed.map((c) => c.source.slice(0, 2))).toEqual([['b', 1]]);
    expect(diff.same).toBe(1);
  });

  it('compares NULL values', async () => {
    const source: Row[] = [[1, null, null], [2, null, 5], [3, 'x', null]];
    const target: Row[] = [[1, null, null], [2, '', 5], [3, 'x', 0]];
    const diff = await mergeDiff(arrayCursor(source), arrayCursor(target), layout);
    expect(diff.same).toBe(1);
    expect(diff.changed.map((c) => c.changed)).toEqual([[0], [1]]);
  });

  it('matches numeric keys of different JS types', async () => {
    const source: Row[] = [['9007199254740993', 'a', 1], [10, 'b', 2]];
    const target: Row[] = [[10, 'b', 2]];
    const diff = await mergeDiff(arrayCursor([source[1], source[0]]), arrayCursor(target), layout);
    expect(diff.same).toBe(1);
    expect(diff.added).toEqual([['9007199254740993', 'a', 1]]);
  });

  it('rejects duplicate keys', async () => {
    const source: Row[] = [[1, 'a', 1], [1, 'b', 2]];
    await expect(mergeDiff(arrayCursor(source), arrayCursor([]), layout)).rejects.toThrow(/not unique in the source/);
  });

  it('rejects keys out of order', async () => {
    const target: Row[] = [[2, 'a', 1], [1, 'b', 2]];
    await expect(mergeDiff(arrayCursor([]), arrayCursor(target), layout)).rejects.toThrow(/target table returned keys out of order/);
  });

  it('stops at a truncated side without guessing about unseen rows', async () => {
    // The source stopped at the row limit after key 2; target rows after that cannot be classified.
    const source: Row[] = [[1, 'a', 1], [2, 'b', 2]];
    const target: Row[] = [[1, 'a', 1], [3, 'c', 3], [4, 'd', 4]];
    const diff = await mergeDiff(arrayCursor(source, true), arrayCursor(target), layout);
    expect(diff.truncated).toBe(true);
    expect(diff.added).toEqual([[2, 'b', 2]]);
    expect(diff.removed).toEqual([]);
    expect(diff.same).toBe(1);
  });

  it('reports truncation when the other side ended normally', async () => {
    const source: Row[] = [[1, 'a', 1], [2, 'b', 2]];
    const diff = await mergeDiff(arrayCursor(source, true), arrayCursor([]), layout);
    expect(diff.added).toHaveLength(2);
    expect(diff.truncated).toBe(true);
  });

  it('can be cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(mergeDiff(arrayCursor([[1, 'a', 1]]), arrayCursor([[2, 'a', 1]]), layout, controller.signal)).rejects.toThrow();
  });
});

describe('changedColumns', () => {
  it('lists every differing compared column', () => {
    expect(changedColumns([1, 'a', 1], [1, 'b', 2], layout)).toEqual([0, 1]);
    expect(changedColumns([1, 'a', '1.0'], [1, 'a', 1], layout)).toEqual([]);
  });
});
