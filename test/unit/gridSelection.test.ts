import { describe, expect, it } from 'vitest';
import {
  cellCount,
  cellSelection,
  clampSelection,
  collapse,
  extendTo,
  extractBlock,
  isInRange,
  move,
  moveToEdge,
  normalize,
  selectAll,
  selectColumns,
  selectRows,
  selectedColumns,
  selectedCells,
  type GridSelection,
} from '../../webview-ui/grid/selection';

const bounds = { rows: 10, cols: 5 };
const sel = (ar: number, ac: number, fr: number, fc: number): GridSelection => ({
  anchor: { row: ar, col: ac },
  focus: { row: fr, col: fc },
});

describe('normalize', () => {
  it('orders the corners of a rectangle drawn in any direction', () => {
    expect(normalize(sel(4, 3, 1, 0))).toEqual({ top: 1, left: 0, bottom: 4, right: 3 });
    expect(normalize(sel(1, 3, 4, 0))).toEqual({ top: 1, left: 0, bottom: 4, right: 3 });
    expect(normalize(cellSelection(2, 2))).toEqual({ top: 2, left: 2, bottom: 2, right: 2 });
  });

  it('counts cells and tests membership', () => {
    const range = normalize(sel(1, 1, 3, 2));
    expect(cellCount(range)).toBe(6);
    expect(isInRange(range, 2, 2)).toBe(true);
    expect(isInRange(range, 0, 2)).toBe(false);
    expect(isInRange(range, 2, 3)).toBe(false);
  });
});

describe('extend and collapse', () => {
  it('keeps the anchor and moves the focus', () => {
    expect(extendTo(cellSelection(1, 1), { row: 3, col: 0 })).toEqual(sel(1, 1, 3, 0));
  });

  it('collapses to the anchor (the active cell)', () => {
    expect(collapse(sel(1, 1, 3, 0))).toEqual(cellSelection(1, 1));
  });
});

describe('move', () => {
  it('moves the active cell and collapses the range', () => {
    expect(move(sel(2, 2, 5, 4), 1, 0, bounds, false)).toEqual(cellSelection(3, 2));
  });

  it('stays inside the grid', () => {
    expect(move(cellSelection(0, 0), -1, -1, bounds, false)).toEqual(cellSelection(0, 0));
    expect(move(cellSelection(9, 4), 5, 5, bounds, false)).toEqual(cellSelection(9, 4));
  });

  it('extends from the focus with shift', () => {
    expect(move(sel(2, 2, 3, 2), 1, 1, bounds, true)).toEqual(sel(2, 2, 4, 3));
    expect(move(sel(2, 2, 9, 2), 3, 0, bounds, true)).toEqual(sel(2, 2, 9, 2));
  });

  it('starts at the first cell when nothing is selected', () => {
    expect(move(null, 1, 0, bounds, false)).toEqual(cellSelection(0, 0));
    expect(move(null, 1, 0, { rows: 0, cols: 3 }, false)).toBeNull();
  });

  it('jumps to an edge', () => {
    expect(moveToEdge(cellSelection(3, 2), 'down', bounds, false)).toEqual(cellSelection(9, 2));
    expect(moveToEdge(cellSelection(3, 2), 'left', bounds, false)).toEqual(cellSelection(3, 0));
    expect(moveToEdge(cellSelection(3, 2), 'right', bounds, true)).toEqual(sel(3, 2, 3, 4));
    expect(moveToEdge(cellSelection(3, 2), 'up', bounds, true)).toEqual(sel(3, 2, 0, 2));
  });
});

describe('rows, columns and all', () => {
  it('selects whole rows, also extending from an earlier row', () => {
    expect(selectRows(4, 4, bounds)).toEqual(sel(4, 0, 4, 4));
    expect(selectRows(2, 6, bounds)).toEqual(sel(2, 0, 6, 4));
  });

  it('selects whole columns', () => {
    expect(selectColumns(3, 3, bounds)).toEqual(sel(0, 3, 9, 3));
    expect(selectColumns(1, 0, bounds)).toEqual(sel(0, 1, 9, 0));
  });

  it('selects everything, or nothing in an empty grid', () => {
    expect(selectAll(bounds)).toEqual(sel(0, 0, 9, 4));
    expect(selectAll({ rows: 0, cols: 4 })).toBeNull();
    expect(selectRows(0, 0, { rows: 3, cols: 0 })).toBeNull();
  });
});

describe('clampSelection', () => {
  it('keeps a selection that still fits', () => {
    const s = sel(1, 1, 2, 2);
    expect(clampSelection(s, bounds)).toBe(s);
  });

  it('shrinks to the new bounds', () => {
    expect(clampSelection(sel(1, 1, 8, 4), { rows: 4, cols: 3 })).toEqual(sel(1, 1, 3, 2));
  });

  it('clears when the grid is empty', () => {
    expect(clampSelection(sel(1, 1, 2, 2), { rows: 0, cols: 3 })).toBeNull();
    expect(clampSelection(null, bounds)).toBeNull();
  });
});

describe('iterating', () => {
  it('visits cells row by row', () => {
    expect([...selectedCells(normalize(sel(1, 2, 0, 1)))]).toEqual([
      { row: 0, col: 1 },
      { row: 0, col: 2 },
      { row: 1, col: 1 },
      { row: 1, col: 2 },
    ]);
  });

  it('lists selected column indexes', () => {
    expect(selectedColumns(normalize(sel(0, 3, 0, 1)))).toEqual([1, 2, 3]);
  });

  it('extracts the block of values and column names', () => {
    const rows = [
      ['a', 1, null],
      ['b', 2, true],
      ['c', 3, false],
    ];
    const block = extractBlock(normalize(sel(1, 1, 2, 2)), ['x', 'y', 'z'], (r, c) => rows[r]?.[c] ?? null);
    expect(block).toEqual({ columns: ['y', 'z'], rows: [[2, true], [3, false]] });
  });
});
