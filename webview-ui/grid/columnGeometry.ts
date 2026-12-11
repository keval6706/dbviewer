/**
 * Mapping between the grid's view columns (as shown, after reordering and hiding) and the data
 * columns of its rows, plus the geometry of pinned columns. Pure functions.
 *
 * The selection lives in view columns, so a rectangle is what the user sees; everything handed
 * to the grid's consumer (ranges, active cells, edits) uses data column indexes.
 */
import type { CellRange, GridSelection } from './selection';

/** A view-column range as data columns: `cols` lists the selected data columns in view order. */
export function toDataRange(view: CellRange, visible: readonly number[]): CellRange {
  const cols = visible.slice(view.left, view.right + 1);
  return {
    top: view.top,
    bottom: view.bottom,
    left: cols.length ? Math.min(...cols) : view.left,
    right: cols.length ? Math.max(...cols) : view.right,
    cols,
  };
}

/** View index of a data column, or -1 when it is hidden. */
export function viewColumnOf(visible: readonly number[], dataCol: number): number {
  return visible.indexOf(dataCol);
}

/**
 * Keeps a selection on the same data columns after the layout changed (move, pin, show).
 * Null when one of its corner columns is no longer shown.
 */
export function remapSelection(
  selection: GridSelection | null,
  before: readonly number[],
  after: readonly number[],
): GridSelection | null {
  if (!selection) return null;
  const anchorCol = viewColumnOf(after, before[selection.anchor.col] ?? -1);
  const focusCol = viewColumnOf(after, before[selection.focus.col] ?? -1);
  if (anchorCol < 0 || focusCol < 0) return null;
  return { anchor: { ...selection.anchor, col: anchorCol }, focus: { ...selection.focus, col: focusCol } };
}

/** Left offset (for position: sticky) of each pinned column; `start` is the row-number column's width. */
export function pinnedOffsets(widths: readonly number[], pinnedCount: number, start: number): number[] {
  return widths.slice(0, pinnedCount).reduce<number[]>((acc, _w, i) => [...acc, i === 0 ? start : acc[i - 1] + widths[i - 1]], []);
}

export interface HorizontalView {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly rowNumberWidth: number;
}

/** scrollLeft that brings view column `col` into sight, clear of the row numbers and pinned columns. */
export function columnScrollLeft(view: HorizontalView, widths: readonly number[], col: number, pinnedCount: number): number {
  if (col < pinnedCount) return view.scrollLeft;
  const sum = (to: number) => widths.slice(0, to).reduce((a, b) => a + b, 0);
  const frozen = view.rowNumberWidth + sum(pinnedCount);
  const left = view.rowNumberWidth + sum(col);
  const right = left + (widths[col] ?? 0);
  if (left < view.scrollLeft + frozen) return left - frozen;
  if (right > view.scrollLeft + view.clientWidth) return Math.min(left - frozen, right - view.clientWidth);
  return view.scrollLeft;
}
