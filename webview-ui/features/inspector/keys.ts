/** Keyboard handling shared by the grid and the transposed view. */

export type RowKeyAction = 'previous' | 'next' | 'inspect';

interface KeyLike {
  readonly key: string;
  readonly target: EventTarget | null;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/** True when the key belongs to a text field, select or editor rather than to the grid. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.isContentEditable) return true;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) return true;
  return typeof el.closest === 'function' && el.closest('[role="dialog"],.editing') !== null;
}

/** Maps a key press on the grid to a row action; `vertical` grids move with ↑/↓, transposed ones with ←/→. */
export function rowKeyAction(event: KeyLike, vertical: boolean): RowKeyAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return null;
  switch (event.key) {
    case ' ':
    case 'Enter':
      return 'inspect';
    case vertical ? 'ArrowUp' : 'ArrowLeft':
      return 'previous';
    case vertical ? 'ArrowDown' : 'ArrowRight':
      return 'next';
    default:
      return null;
  }
}
