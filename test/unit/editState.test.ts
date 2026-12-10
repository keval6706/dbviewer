import { describe, expect, it } from 'vitest';
import {
  addInsert,
  EMPTY_EDITS,
  parseInput,
  pendingCount,
  removeInsert,
  setCell,
  setInsertCell,
  toggleDelete,
  toRowEdits,
} from '../../webview-ui/editState';

const columns = ['id', 'name', 'score'];
const rows = [
  [1, 'Ann', 10],
  [2, 'Bob', null],
];

describe('edit state', () => {
  it('tracks cell changes without mutating the previous state', () => {
    const next = setCell(EMPTY_EDITS, 0, 'name', 'Anna', 'Ann');
    expect(EMPTY_EDITS.updates).toEqual({});
    expect(next.updates).toEqual({ 0: { name: 'Anna' } });
    expect(pendingCount(next)).toBe(1);
  });

  it('clears a change when the value returns to the original', () => {
    const changed = setCell(EMPTY_EDITS, 0, 'name', 'Anna', 'Ann');
    expect(setCell(changed, 0, 'name', 'Ann', 'Ann').updates).toEqual({});
  });

  it('builds delete, update and insert edits keyed by the primary key', () => {
    let state = setCell(EMPTY_EDITS, 1, 'score', 5, null);
    state = toggleDelete(state, 0);
    state = addInsert(state);
    state = setInsertCell(state, 0, 'name', 'Cy');
    expect(toRowEdits(state, rows, columns, ['id'])).toEqual([
      { kind: 'delete', key: { id: 1 } },
      { kind: 'update', key: { id: 2 }, changes: { score: 5 }, expected: { score: rows[1][2] } },
      { kind: 'insert', values: { name: 'Cy' } },
    ]);
    expect(pendingCount(state)).toBe(3);
  });

  it('drops updates for rows that are also deleted', () => {
    let state = setCell(EMPTY_EDITS, 0, 'name', 'X', 'Ann');
    state = toggleDelete(state, 0);
    expect(toRowEdits(state, rows, columns, ['id'])).toEqual([{ kind: 'delete', key: { id: 1 } }]);
    expect(pendingCount(state)).toBe(1);
    expect(toggleDelete(state, 0).deletes).toEqual([]);
  });

  it('can clear insert cells and remove inserted rows', () => {
    let state = addInsert(addInsert(EMPTY_EDITS));
    state = setInsertCell(state, 1, 'name', 'x');
    state = setInsertCell(state, 1, 'name', undefined);
    expect(state.inserts[1]).toEqual({});
    expect(removeInsert(state, 0).inserts).toHaveLength(1);
  });
});

describe('parseInput', () => {
  const int = { dataType: 'integer', nullable: true };
  const bool = { dataType: 'boolean', nullable: true };
  const text = { dataType: 'text', nullable: true };

  it('uses the column type, even when the old value was NULL', () => {
    expect(parseInput('42', null, int)).toBe(42);
    expect(parseInput('4x', 7, int)).toBe('4x');
    expect(parseInput('t', null, bool)).toBe(true);
    expect(parseInput('0', null, { dataType: 'tinyint(1)', nullable: false })).toBe(false);
    expect(parseInput('42', null, text)).toBe('42');
  });

  it('turns empty input into NULL for nullable non-text columns only', () => {
    expect(parseInput('', 7, int)).toBeNull();
    expect(parseInput('', '2026-01-01', { dataType: 'date', nullable: true })).toBeNull();
    expect(parseInput('', 7, { dataType: 'integer', nullable: false })).toBe('');
    expect(parseInput('', 'a', text)).toBe('');
  });

  it('keeps huge integers as exact text', () => {
    expect(parseInput('9007199254740993', null, { dataType: 'bigint', nullable: false })).toBe('9007199254740993');
    expect(parseInput('-12.5', null, { dataType: 'numeric(10,2)', nullable: false })).toBe(-12.5);
    expect(parseInput('12345678901234567.89', null, { dataType: 'numeric', nullable: false })).toBe('12345678901234567.89');
  });

  it('falls back to the original value type without a hint', () => {
    expect(parseInput('42', 7)).toBe(42);
    expect(parseInput('false', true)).toBe(false);
    expect(parseInput('hello', null)).toBe('hello');
  });
});
