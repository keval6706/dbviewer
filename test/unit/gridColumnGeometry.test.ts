import { describe, expect, it } from 'vitest';
import {
  columnScrollLeft,
  pinnedOffsets,
  remapSelection,
  toDataRange,
  viewColumnOf,
} from '../../webview-ui/grid/columnGeometry';
import { columnMoveKey } from '../../webview-ui/grid/gridKeys';
import { estimateWidth } from '../../webview-ui/grid/columnWidths';
import { cellCount, extractBlock, isInRange, selectedCells, selectedColumns } from '../../webview-ui/grid/selection';

// View shows data columns 3, 0, 2 (column 1 hidden, 3 moved first).
const VISIBLE = [3, 0, 2];

describe('toDataRange (view columns to data columns)', () => {
  it('maps the selected view columns to data indexes, in view order', () => {
    const range = toDataRange({ top: 1, bottom: 2, left: 0, right: 1 }, VISIBLE);
    expect(range).toEqual({ top: 1, bottom: 2, left: 0, right: 3, cols: [3, 0] });
  });

  it('the data range drives cell iteration, counts and copying without hidden columns', () => {
    const range = toDataRange({ top: 0, bottom: 1, left: 0, right: 2 }, VISIBLE);
    expect(selectedColumns(range)).toEqual([3, 0, 2]);
    expect(cellCount(range)).toBe(6);
    expect([...selectedCells(range)].slice(0, 3)).toEqual([{ row: 0, col: 3 }, { row: 0, col: 0 }, { row: 0, col: 2 }]);
    expect(isInRange(range, 0, 1)).toBe(false);
    expect(isInRange(range, 1, 3)).toBe(true);
    const block = extractBlock(range, ['a', 'b', 'c', 'd'], (row, col) => `${row}:${col}`);
    expect(block).toEqual({ columns: ['d', 'a', 'c'], rows: [['0:3', '0:0', '0:2'], ['1:3', '1:0', '1:2']] });
  });

  it('a range without cols still means left..right', () => {
    expect(selectedColumns({ top: 0, bottom: 0, left: 1, right: 3 })).toEqual([1, 2, 3]);
  });
});

describe('viewColumnOf', () => {
  it('finds where a data column shows, or -1 when hidden', () => {
    expect(viewColumnOf(VISIBLE, 2)).toBe(2);
    expect(viewColumnOf(VISIBLE, 1)).toBe(-1);
  });
});

describe('remapSelection (selection follows its columns when the layout changes)', () => {
  it('keeps the same data columns after a move', () => {
    const selection = { anchor: { row: 2, col: 0 }, focus: { row: 2, col: 0 } }; // data column 3
    expect(remapSelection(selection, VISIBLE, [0, 3, 2])).toEqual({ anchor: { row: 2, col: 1 }, focus: { row: 2, col: 1 } });
  });

  it('clears the selection when a selected column is hidden', () => {
    const selection = { anchor: { row: 0, col: 0 }, focus: { row: 4, col: 2 } };
    expect(remapSelection(selection, VISIBLE, [3, 0])).toBeNull();
    expect(remapSelection(null, VISIBLE, VISIBLE)).toBeNull();
  });
});

describe('pinnedOffsets', () => {
  it('stacks pinned columns after the row numbers', () => {
    expect(pinnedOffsets([100, 80, 60], 2, 56)).toEqual([56, 156]);
    expect(pinnedOffsets([100], 0, 56)).toEqual([]);
  });
});

describe('columnScrollLeft', () => {
  const widths = [100, 100, 100, 100, 100];
  const view = { scrollLeft: 0, clientWidth: 300, rowNumberWidth: 50 };
  it('scrolls a column right of the view into sight', () => {
    expect(columnScrollLeft({ ...view }, widths, 4, 0)).toBe(250);
  });
  it('keeps unpinned columns clear of the pinned ones', () => {
    // One pinned column of 100px: column 2 starts at 50 + 200 = 250 and must not hide under the pin.
    expect(columnScrollLeft({ ...view, scrollLeft: 200 }, widths, 2, 1)).toBe(100);
  });
  it('never scrolls for a pinned column', () => {
    expect(columnScrollLeft({ ...view, scrollLeft: 400 }, widths, 0, 1)).toBe(400);
  });
});

describe('estimateWidth', () => {
  it('fits the longest value or the header, within bounds', () => {
    expect(estimateWidth('id', undefined, [1, 22], 320)).toBe(60);
    expect(estimateWidth('name', 'text', ['x'.repeat(30)], 320)).toBe(30 * 7.5 + 24);
    expect(estimateWidth('n', undefined, ['x'.repeat(500)], 320)).toBe(320);
  });
});

describe('columnMoveKey', () => {
  const key = (k: string, mods: Partial<{ altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }>) => ({
    key: k,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    ...mods,
  });
  it('is Alt+Shift+Left/Right only', () => {
    expect(columnMoveKey(key('ArrowLeft', { altKey: true, shiftKey: true }))).toBe(-1);
    expect(columnMoveKey(key('ArrowRight', { altKey: true, shiftKey: true }))).toBe(1);
    expect(columnMoveKey(key('ArrowRight', { altKey: true }))).toBeNull();
    expect(columnMoveKey(key('ArrowRight', { altKey: true, shiftKey: true, metaKey: true }))).toBeNull();
    expect(columnMoveKey(key('ArrowUp', { altKey: true, shiftKey: true }))).toBeNull();
  });
});
