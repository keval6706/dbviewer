/**
 * How a grid shows its columns: order, hidden, pinned and manual widths, by column key.
 * Shared by the webview (which edits it) and the host (which stores it per table and
 * validates what the webview sends). Pure and immutable.
 */

export interface ColumnLayout {
  /** Column keys in display order. Keys missing here follow in their natural order. */
  readonly order: readonly string[];
  readonly hidden: readonly string[];
  /** Pinned (frozen) columns; they show first, in `order`, and stay visible when scrolling sideways. */
  readonly pinned: readonly string[];
  /** Widths in pixels that the user set (resize or autofit). Others are sized from the data. */
  readonly widths: Readonly<Record<string, number>>;
}

export const EMPTY_COLUMN_LAYOUT: ColumnLayout = { order: [], hidden: [], pinned: [], widths: {} };

export const MIN_COLUMN_WIDTH = 40;
export const MAX_COLUMN_WIDTH = 2000;
/** Upper bound on keys kept per list, so a bad message cannot store something huge. */
export const MAX_LAYOUT_COLUMNS = 2000;
const MAX_KEY_LENGTH = 512;

export function isEmptyLayout(layout: ColumnLayout): boolean {
  return layout.order.length === 0 && layout.hidden.length === 0 && layout.pinned.length === 0 && Object.keys(layout.widths).length === 0;
}

export function clampWidth(width: number): number {
  return Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width)));
}

function keyList(raw: unknown, known: ReadonlySet<string> | null): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_LAYOUT_COLUMNS)) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_KEY_LENGTH) continue;
    if (known && !known.has(item)) continue;
    seen.add(item);
  }
  return [...seen];
}

function widthMap(raw: unknown, known: ReadonlySet<string> | null): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>)
    .slice(0, MAX_LAYOUT_COLUMNS)
    .filter((entry): entry is [string, number] => {
      const [key, value] = entry;
      return key.length > 0 && key.length <= MAX_KEY_LENGTH && (!known || known.has(key)) && typeof value === 'number' && Number.isFinite(value);
    })
    .map(([key, value]) => [key, clampWidth(value)] as const);
  return Object.fromEntries(entries);
}

/**
 * Turns untrusted input (a webview message or a stored value) into a valid layout.
 * With `columns`, keys of columns the table no longer has are dropped.
 */
export function sanitizeColumnLayout(raw: unknown, columns?: readonly string[]): ColumnLayout {
  if (!raw || typeof raw !== 'object') return EMPTY_COLUMN_LAYOUT;
  const value = raw as Record<string, unknown>;
  const known = columns ? new Set(columns) : null;
  return {
    order: keyList(value.order, known),
    hidden: keyList(value.hidden, known),
    pinned: keyList(value.pinned, known),
    widths: widthMap(value.widths, known),
  };
}

/** Tables whose column layout is remembered; the least recently changed are forgotten first. */
export const MAX_REMEMBERED_LAYOUTS = 500;

/**
 * The stored map of layouts by table key with `layout` saved for `key` (moved to the end, as the
 * most recent), or removed when the layout is empty. Keeps at most `max` tables.
 */
export function withColumnLayout(
  all: Readonly<Record<string, unknown>>,
  key: string,
  layout: ColumnLayout,
  max = MAX_REMEMBERED_LAYOUTS,
): Record<string, unknown> {
  const others = Object.entries(all).filter(([k]) => k !== key);
  if (isEmptyLayout(layout)) return Object.fromEntries(others.slice(-max));
  return Object.fromEntries([...others.slice(-(max - 1)), [key, layout]]);
}
