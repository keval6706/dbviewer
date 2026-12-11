import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { MIN_COLUMN_WIDTH } from '../../src/shared/columnLayout';
import type { CellValue } from '../../src/shared/types';
import { pinnedOffsets, remapSelection } from './columnGeometry';
import {
  canMoveColumn,
  columnKeys,
  EMPTY_COLUMN_LAYOUT,
  hideColumns,
  isEmptyLayout,
  moveColumn,
  moveColumnBy,
  pinColumns,
  reconcileLayout,
  resolveColumns,
  setColumnWidth,
  showAllColumns,
  unpinColumns,
  type ColumnLayout,
  type DropSide,
} from './columnLayout';
import { autofitWidth, initialWidths } from './columnWidths';
import type { GridSelection } from './selection';

export interface UseGridColumnsOptions {
  readonly columns: readonly string[];
  readonly types?: readonly (string | undefined)[];
  readonly rows: readonly { readonly cells: readonly CellValue[] }[];
  /** Controlled layout (e.g. remembered per table). Without it the grid keeps its own for the session. */
  readonly layout?: ColumnLayout;
  readonly onLayoutChange?: (layout: ColumnLayout) => void;
  readonly setSelection: Dispatch<SetStateAction<GridSelection | null>>;
  /** Width of the row-number column, where pinned columns start. */
  readonly rowNumberWidth: number;
}

/** The grid's columns as shown, and the actions that change them. View indexes everywhere. */
export interface GridColumns {
  readonly keys: readonly string[];
  readonly layout: ColumnLayout;
  /** Data column index per view column. */
  readonly visible: readonly number[];
  readonly pinnedCount: number;
  readonly hiddenCount: number;
  /** Width per view column. */
  readonly widths: readonly number[];
  /** Sticky left offset per pinned view column. */
  readonly offsets: readonly number[];
  readonly template: string;
  readonly isCustomized: boolean;
  readonly hide: (viewCols: readonly number[]) => void;
  readonly showAll: () => void;
  readonly pin: (viewCols: readonly number[]) => void;
  readonly unpin: (viewCols: readonly number[]) => void;
  readonly canMoveBy: (viewCol: number, delta: -1 | 1) => boolean;
  readonly moveBy: (viewCol: number, delta: -1 | 1) => void;
  readonly moveTo: (fromView: number, toView: number, side: DropSide) => void;
  readonly startResize: (viewCol: number, startX: number) => void;
  readonly autofit: (viewCol: number) => void;
  readonly reset: () => void;
}

const sameColumns = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** Column layout of one grid: controlled or session-only, with live resizing and the selection kept on its columns. */
export function useGridColumns(options: UseGridColumnsOptions): GridColumns {
  const { columns, types, rows } = options;
  const [own, setOwn] = useState<ColumnLayout>(EMPTY_COLUMN_LAYOUT);
  /** Width while dragging a resize handle; committed to the layout on mouse up. */
  const [dragging, setDragging] = useState<{ readonly key: string; readonly width: number } | null>(null);
  const layout = options.layout ?? own;
  const keys = useMemo(() => columnKeys(columns), [columns]);
  const view = useMemo(() => resolveColumns(layout, keys), [layout, keys]);
  const auto = useMemo(() => initialWidths(columns, rows, types), [columns, rows, types]);
  const widths = useMemo(
    () =>
      view.visible.map((d) => {
        const key = keys[d];
        return dragging?.key === key ? dragging.width : layout.widths[key] ?? auto[d] ?? 0;
      }),
    [view, keys, layout.widths, auto, dragging],
  );
  const offsets = useMemo(() => pinnedOffsets(widths, view.pinnedCount, options.rowNumberWidth), [widths, view.pinnedCount, options.rowNumberWidth]);
  const template = `${options.rowNumberWidth}px ${widths.map((w) => `${w}px`).join(' ')}`;

  // Whoever changed the layout (this grid's menu or the consumer's column picker), the selection stays on its columns.
  const shown = useRef(view.visible);
  useEffect(() => {
    const before = shown.current;
    shown.current = view.visible;
    if (sameColumns(before, view.visible)) return;
    options.setSelection((current) => remapSelection(current, before, view.visible));
  }, [view.visible]);

  const commit = (next: ColumnLayout) => {
    if (next === layout) return;
    if (options.layout === undefined) setOwn(next);
    options.onLayoutChange?.(next);
  };
  /** Applies an operation to the layout fitted to the current columns, so dropped columns are forgotten. */
  const update = (op: (base: ColumnLayout) => ColumnLayout) => {
    const base = reconcileLayout(layout, keys);
    const next = op(base);
    commit(next === base ? layout : next);
  };
  const keysOf = (viewCols: readonly number[]) => viewCols.map((v) => keys[view.visible[v] ?? -1]).filter((k): k is string => k !== undefined);
  const keyAt = (viewCol: number): string | undefined => keys[view.visible[viewCol] ?? -1];

  const startResize = (viewCol: number, startX: number) => {
    const key = keyAt(viewCol);
    if (key === undefined) return;
    const startWidth = widths[viewCol] ?? 0;
    let latest = startWidth;
    const move = (e: MouseEvent) => {
      latest = Math.max(MIN_COLUMN_WIDTH, startWidth + e.clientX - startX);
      setDragging({ key, width: latest });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setDragging(null);
      if (latest !== startWidth) update((base) => setColumnWidth(base, key, latest));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return {
    keys,
    layout,
    visible: view.visible,
    pinnedCount: view.pinnedCount,
    hiddenCount: view.hiddenCount,
    widths,
    offsets,
    template,
    isCustomized: !isEmptyLayout(layout),
    hide: (viewCols) => update((base) => hideColumns(base, keys, keysOf(viewCols))),
    showAll: () => update(showAllColumns),
    pin: (viewCols) => update((base) => pinColumns(base, keys, keysOf(viewCols))),
    unpin: (viewCols) => update((base) => unpinColumns(base, keys, keysOf(viewCols))),
    canMoveBy: (viewCol, delta) => {
      const key = keyAt(viewCol);
      return key !== undefined && canMoveColumn(layout, keys, key, delta);
    },
    moveBy: (viewCol, delta) => {
      const key = keyAt(viewCol);
      if (key !== undefined) update((base) => moveColumnBy(base, keys, key, delta));
    },
    moveTo: (fromView, toView, side) => {
      const key = keyAt(fromView);
      const target = keyAt(toView);
      if (key !== undefined && target !== undefined) update((base) => moveColumn(base, keys, key, target, side));
    },
    startResize,
    autofit: (viewCol) => {
      const d = view.visible[viewCol];
      const key = keyAt(viewCol);
      if (d === undefined || key === undefined) return;
      update((base) => setColumnWidth(base, key, autofitWidth(columns[d] ?? '', types?.[d], rows, d)));
    },
    reset: () => commit(EMPTY_COLUMN_LAYOUT),
  };
}
