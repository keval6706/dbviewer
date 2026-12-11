import { describe, expect, it } from 'vitest';
import { gridKey } from '../../webview-ui/grid/gridKeys';
import { cellSelection, type GridSelection } from '../../webview-ui/grid/selection';

const bounds = { rows: 100, cols: 6 };
const key = (k: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});
const sel = (ar: number, ac: number, fr: number, fc: number): GridSelection => ({
  anchor: { row: ar, col: ac },
  focus: { row: fr, col: fc },
});
const at = cellSelection(10, 2);

describe('gridKey', () => {
  it('moves with arrows and extends with shift', () => {
    expect(gridKey(key('ArrowDown'), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(11, 2) });
    expect(gridKey(key('ArrowLeft'), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(10, 1) });
    expect(gridKey(key('ArrowRight', { shiftKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: sel(10, 2, 10, 3) });
  });

  it('jumps to edges with Ctrl/Cmd+arrow', () => {
    expect(gridKey(key('ArrowDown', { metaKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(99, 2) });
    expect(gridKey(key('ArrowUp', { ctrlKey: true, shiftKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: sel(10, 2, 0, 2) });
  });

  it('handles Home, End, PageUp and PageDown', () => {
    expect(gridKey(key('Home'), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(10, 0) });
    expect(gridKey(key('End'), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(10, 5) });
    expect(gridKey(key('Home', { ctrlKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(0, 0) });
    expect(gridKey(key('End', { metaKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(99, 5) });
    expect(gridKey(key('PageDown'), at, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(30, 2) });
    expect(gridKey(key('PageUp', { shiftKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: sel(10, 2, 0, 2) });
  });

  it('selects all and copies with Ctrl/Cmd', () => {
    expect(gridKey(key('a', { metaKey: true }), at, bounds, 20)).toEqual({ kind: 'select', selection: sel(0, 0, 99, 5) });
    expect(gridKey(key('A', { ctrlKey: true }), null, bounds, 20)).toEqual({ kind: 'select', selection: sel(0, 0, 99, 5) });
    expect(gridKey(key('c', { ctrlKey: true }), at, bounds, 20)).toEqual({ kind: 'copy' });
    expect(gridKey(key('c', { ctrlKey: true }), null, bounds, 20)).toBeNull();
  });

  it('collapses a range with Escape, and ignores it otherwise', () => {
    expect(gridKey(key('Escape'), sel(1, 1, 4, 4), bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(1, 1) });
    expect(gridKey(key('Escape'), at, bounds, 20)).toBeNull();
  });

  it('leaves other keys alone', () => {
    expect(gridKey(key(' '), at, bounds, 20)).toBeNull();
    expect(gridKey(key('Enter'), at, bounds, 20)).toBeNull();
    expect(gridKey(key('x'), at, bounds, 20)).toBeNull();
    expect(gridKey(key('ArrowDown', { altKey: true }), at, bounds, 20)).toBeNull();
    expect(gridKey(key('c'), at, bounds, 20)).toBeNull();
  });

  it('selects the first cell on the first arrow', () => {
    expect(gridKey(key('ArrowDown'), null, bounds, 20)).toEqual({ kind: 'select', selection: cellSelection(0, 0) });
  });
});
