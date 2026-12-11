import { describe, expect, it } from 'vitest';
import { EMPTY_EDITS, pendingCount, setCell, setCellDefault, toggleDelete, toRowEdits } from '../../webview-ui/editState';

const columns = ['id', 'name', 'score'];
const rows = [
  [1, 'Ann', 10],
  [2, 'Bob', null],
];

describe('DEFAULT on existing rows', () => {
  it('marks a cell as DEFAULT and replaces any typed value', () => {
    const typed = setCell(EMPTY_EDITS, 0, 'score', 5, 10);
    const next = setCellDefault(typed, 0, 'score');
    expect(next.updates).toEqual({});
    expect(next.updateDefaults).toEqual({ 0: ['score'] });
    expect(typed.updateDefaults).toEqual({});
    expect(pendingCount(next)).toBe(1);
  });

  it('does not list a column twice', () => {
    const next = setCellDefault(setCellDefault(EMPTY_EDITS, 0, 'score'), 0, 'score');
    expect(next.updateDefaults).toEqual({ 0: ['score'] });
  });

  it('typing a value (even the original) clears the DEFAULT marker', () => {
    const marked = setCellDefault(EMPTY_EDITS, 1, 'score');
    expect(setCell(marked, 1, 'score', 3, null).updateDefaults).toEqual({});
    expect(pendingCount(setCell(marked, 1, 'score', null, null))).toBe(0);
  });

  it('counts a row once when it has both values and DEFAULTs', () => {
    const next = setCellDefault(setCell(EMPTY_EDITS, 0, 'name', 'X', 'Ann'), 0, 'score');
    expect(pendingCount(next)).toBe(1);
    expect(pendingCount(toggleDelete(next, 0))).toBe(1);
  });

  it('sends DEFAULT columns with their loaded values as expected', () => {
    const next = setCellDefault(setCell(EMPTY_EDITS, 0, 'name', 'X', 'Ann'), 0, 'score');
    expect(toRowEdits(next, rows, columns, ['id'])).toEqual([
      { kind: 'update', key: { id: 1 }, changes: { name: 'X' }, defaults: ['score'], expected: { name: 'Ann', score: 10 } },
    ]);
    const onlyDefault = setCellDefault(EMPTY_EDITS, 1, 'score');
    expect(toRowEdits(onlyDefault, rows, columns, ['id'])).toEqual([
      { kind: 'update', key: { id: 2 }, changes: {}, defaults: ['score'], expected: { score: null } },
    ]);
  });

  it('drops DEFAULTs of deleted rows', () => {
    const next = toggleDelete(setCellDefault(EMPTY_EDITS, 0, 'score'), 0);
    expect(toRowEdits(next, rows, columns, ['id'])).toEqual([{ kind: 'delete', key: { id: 1 } }]);
  });
});
