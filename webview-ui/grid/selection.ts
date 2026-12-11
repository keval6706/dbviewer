/**
 * Spreadsheet-like selection model for the results grid. Pure and immutable: every
 * operation returns a new selection (or null for "nothing selected").
 *
 * The anchor is the active cell (where the selection started); the focus is the
 * corner that moves when the range is extended with Shift or by dragging.
 */
import type { CellValue } from '../../src/shared/types';

export interface CellPos {
  readonly row: number;
  readonly col: number;
}

export interface GridSelection {
  readonly anchor: CellPos;
  readonly focus: CellPos;
}

/** Inclusive rectangle of selected cells. */
export interface CellRange {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  /**
   * The selected columns, left to right as shown, when the grid shows its columns reordered or
   * with some hidden (see toDataRange). Then left/right are only their smallest and largest index.
   * Without it the selected columns are left..right.
   */
  readonly cols?: readonly number[];
}

export interface GridBounds {
  readonly rows: number;
  readonly cols: number;
}

export type Edge = 'up' | 'down' | 'left' | 'right';

/** Selected values as a rectangle, with the names of the selected columns. */
export interface CellBlock {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
}

export function cellSelection(row: number, col: number): GridSelection {
  const pos = { row, col };
  return { anchor: pos, focus: pos };
}

export function normalize(selection: GridSelection): CellRange {
  const { anchor, focus } = selection;
  return {
    top: Math.min(anchor.row, focus.row),
    left: Math.min(anchor.col, focus.col),
    bottom: Math.max(anchor.row, focus.row),
    right: Math.max(anchor.col, focus.col),
  };
}

export function cellCount(range: CellRange): number {
  const width = range.cols ? range.cols.length : range.right - range.left + 1;
  return (range.bottom - range.top + 1) * width;
}

export function isInRange(range: CellRange, row: number, col: number): boolean {
  if (row < range.top || row > range.bottom) return false;
  return range.cols ? range.cols.includes(col) : col >= range.left && col <= range.right;
}

export function extendTo(selection: GridSelection, focus: CellPos): GridSelection {
  return { anchor: selection.anchor, focus };
}

/** Back to the active cell alone. */
export function collapse(selection: GridSelection): GridSelection {
  return { anchor: selection.anchor, focus: selection.anchor };
}

const isEmpty = (bounds: GridBounds): boolean => bounds.rows <= 0 || bounds.cols <= 0;

function clampPos(pos: CellPos, bounds: GridBounds): CellPos {
  return {
    row: Math.min(bounds.rows - 1, Math.max(0, pos.row)),
    col: Math.min(bounds.cols - 1, Math.max(0, pos.col)),
  };
}

/**
 * Moves by rows/columns. Without `extend` the active cell moves and the range collapses;
 * with it the focus moves and the anchor stays. With nothing selected, starts at the first cell.
 */
export function move(
  selection: GridSelection | null,
  dRow: number,
  dCol: number,
  bounds: GridBounds,
  extend: boolean,
): GridSelection | null {
  if (isEmpty(bounds)) return null;
  if (!selection) return cellSelection(0, 0);
  if (extend) {
    const focus = clampPos({ row: selection.focus.row + dRow, col: selection.focus.col + dCol }, bounds);
    return extendTo(selection, focus);
  }
  const next = clampPos({ row: selection.anchor.row + dRow, col: selection.anchor.col + dCol }, bounds);
  return cellSelection(next.row, next.col);
}

/** Ctrl/Cmd+arrow: jumps to the first or last row or column. */
export function moveToEdge(selection: GridSelection | null, edge: Edge, bounds: GridBounds, extend: boolean): GridSelection | null {
  const far = Math.max(bounds.rows, bounds.cols);
  const delta: Record<Edge, readonly [number, number]> = {
    up: [-far, 0],
    down: [far, 0],
    left: [0, -far],
    right: [0, far],
  };
  const [dRow, dCol] = delta[edge];
  return move(selection, dRow, dCol, bounds, extend);
}

/** Whole rows from `fromRow` to `toRow`; the active cell is the first cell of `fromRow`. */
export function selectRows(fromRow: number, toRow: number, bounds: GridBounds): GridSelection | null {
  if (isEmpty(bounds)) return null;
  return {
    anchor: clampPos({ row: fromRow, col: 0 }, bounds),
    focus: clampPos({ row: toRow, col: bounds.cols - 1 }, bounds),
  };
}

/** Whole columns from `fromCol` to `toCol`; the active cell is the top cell of `fromCol`. */
export function selectColumns(fromCol: number, toCol: number, bounds: GridBounds): GridSelection | null {
  if (isEmpty(bounds)) return null;
  return {
    anchor: clampPos({ row: 0, col: fromCol }, bounds),
    focus: clampPos({ row: bounds.rows - 1, col: toCol }, bounds),
  };
}

export function selectAll(bounds: GridBounds): GridSelection | null {
  return selectRows(0, bounds.rows - 1, bounds);
}

/** Fits a selection into new bounds (e.g. after a reload with fewer rows); null when nothing is left. */
export function clampSelection(selection: GridSelection | null, bounds: GridBounds): GridSelection | null {
  if (!selection || isEmpty(bounds)) return null;
  const anchor = clampPos(selection.anchor, bounds);
  const focus = clampPos(selection.focus, bounds);
  const same =
    anchor.row === selection.anchor.row &&
    anchor.col === selection.anchor.col &&
    focus.row === selection.focus.row &&
    focus.col === selection.focus.col;
  return same ? selection : { anchor, focus };
}

/** Selected cells, row by row. */
export function* selectedCells(range: CellRange): Generator<CellPos> {
  const cols = selectedColumns(range);
  for (let row = range.top; row <= range.bottom; row++) {
    for (const col of cols) {
      yield { row, col };
    }
  }
}

/** Selected column indexes, left to right as shown. */
export function selectedColumns(range: CellRange): number[] {
  if (range.cols) return [...range.cols];
  return Array.from({ length: range.right - range.left + 1 }, (_, i) => range.left + i);
}

export function extractBlock(
  range: CellRange,
  columns: readonly string[],
  cellAt: (row: number, col: number) => CellValue,
): CellBlock {
  const cols = selectedColumns(range);
  const rows = Array.from({ length: range.bottom - range.top + 1 }, (_, i) =>
    cols.map((col) => cellAt(range.top + i, col)),
  );
  return { columns: cols.map((col) => columns[col] ?? ''), rows };
}
