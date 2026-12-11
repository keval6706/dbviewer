/** Keyboard navigation for the grid's cell selection, as a pure mapping from key to result. */
import {
  cellCount,
  collapse,
  move,
  moveToEdge,
  normalize,
  selectAll,
  type Edge,
  type GridBounds,
  type GridSelection,
} from './selection';

export interface GridKeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

export type GridKeyResult =
  | { readonly kind: 'select'; readonly selection: GridSelection | null }
  | { readonly kind: 'copy' }
  | null;

const ARROWS: Readonly<Record<string, Edge>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
const STEP: Readonly<Record<Edge, readonly [number, number]>> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

const select = (selection: GridSelection | null): GridKeyResult => ({ kind: 'select', selection });

/** `pageRows` is how many rows PageUp/PageDown move. Returns null for keys the grid does not handle. */
export function gridKey(
  event: GridKeyInput,
  selection: GridSelection | null,
  bounds: GridBounds,
  pageRows: number,
): GridKeyResult {
  if (event.altKey) return null;
  const mod = event.ctrlKey || event.metaKey;
  const extend = event.shiftKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (mod && key === 'a') return select(selectAll(bounds));
  if (mod && key === 'c') return selection ? { kind: 'copy' } : null;
  const edge = ARROWS[key];
  if (edge) {
    const [dRow, dCol] = STEP[edge];
    return select(mod ? moveToEdge(selection, edge, bounds, extend) : move(selection, dRow, dCol, bounds, extend));
  }
  const far = Math.max(bounds.rows, bounds.cols);
  switch (key) {
    case 'Home':
      return select(move(selection, mod ? -far : 0, -far, bounds, extend));
    case 'End':
      return select(move(selection, mod ? far : 0, far, bounds, extend));
    case 'PageUp':
      return select(move(selection, -Math.max(1, pageRows), 0, bounds, extend));
    case 'PageDown':
      return select(move(selection, Math.max(1, pageRows), 0, bounds, extend));
    case 'Escape':
      return selection && cellCount(normalize(selection)) > 1 ? select(collapse(selection)) : null;
    default:
      return null;
  }
}

/** Alt+Shift+Left/Right moves the selected column; -1 is left. Null for every other key. */
export function columnMoveKey(event: GridKeyInput): -1 | 1 | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return null;
  if (event.key === 'ArrowLeft') return -1;
  if (event.key === 'ArrowRight') return 1;
  return null;
}
