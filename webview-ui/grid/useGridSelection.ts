import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  cellSelection,
  clampSelection,
  extendTo,
  isInRange,
  normalize,
  selectColumns,
  selectRows,
  type CellRange,
  type GridBounds,
  type GridSelection,
} from './selection';

export interface UseGridSelectionOptions {
  readonly bounds: GridBounds;
  /** Controlled selected row of older consumers; undefined when the consumer doesn't track it. */
  readonly selectedRow?: number | null;
  readonly onSelectRow?: (index: number) => void;
  readonly onSelectionChange?: (range: CellRange | null) => void;
}

type DragMode = 'cells' | 'rows' | null;

/**
 * Selection state of one grid, kept in step with the consumer's selected row
 * (the active cell's row) and fitted into the grid when rows or columns change.
 */
export function useGridSelection({ bounds, selectedRow, onSelectRow, onSelectionChange }: UseGridSelectionOptions) {
  const [selection, setSelection] = useState<GridSelection | null>(null);
  const drag = useRef<DragMode>(null);
  const range = useMemo(() => (selection ? normalize(selection) : null), [selection]);

  // The consumer moved or cleared the selected row (inspector navigation, reload): follow it.
  useEffect(() => {
    if (selectedRow === undefined) return;
    setSelection((current) => {
      if (selectedRow === null) return null;
      if (current && current.anchor.row === selectedRow) return current;
      return clampSelection(cellSelection(selectedRow, current?.anchor.col ?? 0), bounds);
    });
  }, [selectedRow]);

  useEffect(() => {
    setSelection((current) => clampSelection(current, bounds));
  }, [bounds.rows, bounds.cols]);

  const anchorRow = selection?.anchor.row ?? null;
  useEffect(() => {
    if (anchorRow !== null && anchorRow !== selectedRow) onSelectRow?.(anchorRow);
  }, [anchorRow]);

  useEffect(() => {
    onSelectionChange?.(range);
  }, [range]);

  useEffect(() => {
    const stop = () => {
      drag.current = null;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  /** Mouse down on a data cell: select it, or extend with Shift; starts a drag. */
  const cellDown = (event: MouseEvent<HTMLElement>, row: number, col: number) => {
    // Ignore clicks that come through React portals (e.g. the cell editor popover).
    if (event.button !== 0 || !event.currentTarget.contains(event.target as Node)) return;
    const pos = { row, col };
    setSelection((current) => (event.shiftKey && current ? extendTo(current, pos) : cellSelection(row, col)));
    drag.current = 'cells';
  };

  const cellEnter = (row: number, col: number) => {
    if (drag.current !== 'cells') return;
    setSelection((current) => (current ? extendTo(current, { row, col }) : current));
  };

  const rowDown = (event: MouseEvent<HTMLElement>, row: number) => {
    if (event.button !== 0) return;
    setSelection((current) => selectRows(event.shiftKey && current ? current.anchor.row : row, row, bounds));
    drag.current = 'rows';
  };

  const rowEnter = (row: number) => {
    if (drag.current !== 'rows') return;
    setSelection((current) => (current ? selectRows(current.anchor.row, row, bounds) : current));
  };

  const selectColumn = (col: number, extend: boolean) => {
    setSelection((current) => selectColumns(extend && current ? current.anchor.col : col, col, bounds));
  };

  /** Right-click: keep the selection when the cell is inside it, so the menu acts on the whole range. */
  const ensureCell = (row: number, col: number) => {
    setSelection((current) => (current && isInRange(normalize(current), row, col) ? current : cellSelection(row, col)));
  };

  const ensureRow = (row: number) => {
    setSelection((current) => {
      const r = current ? normalize(current) : null;
      return r && row >= r.top && row <= r.bottom && r.left === 0 && r.right === bounds.cols - 1 ? current : selectRows(row, row, bounds);
    });
  };

  const ensureColumn = (col: number) => {
    setSelection((current) => {
      const r = current ? normalize(current) : null;
      return r && col >= r.left && col <= r.right && r.top === 0 && r.bottom === bounds.rows - 1 ? current : selectColumns(col, col, bounds);
    });
  };

  return { selection, range, setSelection, cellDown, cellEnter, rowDown, rowEnter, selectColumn, ensureCell, ensureRow, ensureColumn };
}
