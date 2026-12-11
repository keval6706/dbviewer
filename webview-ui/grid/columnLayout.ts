/**
 * Column layout operations for the grid: which columns show, in what order, which are pinned
 * and how wide. Pure and immutable; columns are addressed by key (see columnKeys).
 */
import { clampWidth, type ColumnLayout } from '../../src/shared/columnLayout';

export { EMPTY_COLUMN_LAYOUT, isEmptyLayout, type ColumnLayout } from '../../src/shared/columnLayout';

/** The grid's columns as shown: data column indexes in view order. */
export interface ColumnView {
  /** Data column index of each visible column, left to right; pinned columns first. */
  readonly visible: readonly number[];
  /** How many of the first visible columns are pinned. */
  readonly pinnedCount: number;
  readonly hiddenCount: number;
}

export type DropSide = 'before' | 'after';

/** One key per column: its name, with `#2`, `#3`… for repeated names (query results can repeat them). */
export function columnKeys(columns: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name}#${n}`;
  });
}

/** Every key in display order: the stored order (known keys only), then the others in natural order. */
export function fullOrder(layout: ColumnLayout, keys: readonly string[]): string[] {
  const known = new Set(keys);
  const ordered = layout.order.filter((k) => known.has(k));
  const placed = new Set(ordered);
  return [...ordered, ...keys.filter((k) => !placed.has(k))];
}

/** Fits a stored layout to the table's current columns: dropped columns are forgotten, new ones go last. */
export function reconcileLayout(layout: ColumnLayout, keys: readonly string[]): ColumnLayout {
  const known = new Set(keys);
  return {
    order: layout.order.length > 0 ? fullOrder(layout, keys) : [],
    hidden: layout.hidden.filter((k) => known.has(k)),
    pinned: layout.pinned.filter((k) => known.has(k)),
    widths: Object.fromEntries(Object.entries(layout.widths).filter(([k]) => known.has(k))),
  };
}

export function resolveColumns(layout: ColumnLayout, keys: readonly string[]): ColumnView {
  const index = new Map(keys.map((k, i) => [k, i]));
  const hidden = new Set(layout.hidden.filter((k) => index.has(k)));
  const pinned = new Set(layout.pinned);
  const shown = fullOrder(layout, keys).filter((k) => !hidden.has(k));
  const left = shown.filter((k) => pinned.has(k));
  const rest = shown.filter((k) => !pinned.has(k));
  return {
    visible: [...left, ...rest].map((k) => index.get(k) ?? 0),
    pinnedCount: left.length,
    hiddenCount: hidden.size,
  };
}

const without = (list: readonly string[], drop: readonly string[]): string[] => list.filter((k) => !drop.includes(k));
const withAll = (list: readonly string[], add: readonly string[]): string[] => [...list, ...add.filter((k) => !list.includes(k))];

/** Hides columns; refuses (returns the layout unchanged) when no column would be left. */
export function hideColumns(layout: ColumnLayout, keys: readonly string[], targets: readonly string[]): ColumnLayout {
  const hidden = withAll(layout.hidden.filter((k) => keys.includes(k)), targets.filter((k) => keys.includes(k)));
  if (hidden.length >= keys.length) return layout;
  return { ...layout, hidden };
}

export function setColumnVisible(layout: ColumnLayout, keys: readonly string[], key: string, visible: boolean): ColumnLayout {
  return visible ? { ...layout, hidden: without(layout.hidden, [key]) } : hideColumns(layout, keys, [key]);
}

export function showAllColumns(layout: ColumnLayout): ColumnLayout {
  return { ...layout, hidden: [] };
}

export function pinColumns(layout: ColumnLayout, keys: readonly string[], targets: readonly string[]): ColumnLayout {
  return { ...layout, pinned: withAll(layout.pinned, targets.filter((k) => keys.includes(k))) };
}

export function unpinColumns(layout: ColumnLayout, _keys: readonly string[], targets: readonly string[]): ColumnLayout {
  return { ...layout, pinned: without(layout.pinned, targets) };
}

/** Moves `key` next to `target`. The column takes the target's pinned state, so dragging into the pinned area pins it. */
export function moveColumn(layout: ColumnLayout, keys: readonly string[], key: string, target: string, side: DropSide): ColumnLayout {
  if (key === target || !keys.includes(key) || !keys.includes(target)) return layout;
  const rest = fullOrder(layout, keys).filter((k) => k !== key);
  const at = rest.indexOf(target) + (side === 'after' ? 1 : 0);
  const order = [...rest.slice(0, at), key, ...rest.slice(at)];
  const targetPinned = layout.pinned.includes(target);
  const pinned = targetPinned ? withAll(layout.pinned, [key]) : without(layout.pinned, [key]);
  return { ...layout, order, pinned };
}

/** The visible neighbour `delta` steps away in the same (pinned or unpinned) area, if any. */
function neighbour(layout: ColumnLayout, keys: readonly string[], key: string, delta: -1 | 1): string | undefined {
  const view = resolveColumns(layout, keys);
  const visibleKeys = view.visible.map((i) => keys[i]);
  const at = visibleKeys.indexOf(key);
  if (at < 0) return undefined;
  const inPinned = at < view.pinnedCount;
  const next = at + delta;
  const sameArea = inPinned ? next >= 0 && next < view.pinnedCount : next >= view.pinnedCount && next < visibleKeys.length;
  return sameArea ? visibleKeys[next] : undefined;
}

export function canMoveColumn(layout: ColumnLayout, keys: readonly string[], key: string, delta: -1 | 1): boolean {
  return neighbour(layout, keys, key, delta) !== undefined;
}

/** Swaps the column with its visible neighbour (Move left / Move right). */
export function moveColumnBy(layout: ColumnLayout, keys: readonly string[], key: string, delta: -1 | 1): ColumnLayout {
  const target = neighbour(layout, keys, key, delta);
  return target === undefined ? layout : moveColumn(layout, keys, key, target, delta < 0 ? 'before' : 'after');
}

export function setColumnWidth(layout: ColumnLayout, key: string, width: number): ColumnLayout {
  return { ...layout, widths: { ...layout.widths, [key]: clampWidth(width) } };
}
