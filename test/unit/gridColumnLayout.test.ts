import { describe, expect, it } from 'vitest';
import { EMPTY_COLUMN_LAYOUT, isEmptyLayout, sanitizeColumnLayout, withColumnLayout, type ColumnLayout } from '../../src/shared/columnLayout';
import {
  canMoveColumn,
  columnKeys,
  fullOrder,
  hideColumns,
  moveColumn,
  moveColumnBy,
  pinColumns,
  reconcileLayout,
  resolveColumns,
  setColumnVisible,
  setColumnWidth,
  showAllColumns,
  unpinColumns,
} from '../../webview-ui/grid/columnLayout';

const KEYS = ['id', 'name', 'email', 'created'];
const layout = (patch: Partial<ColumnLayout>): ColumnLayout => ({ ...EMPTY_COLUMN_LAYOUT, ...patch });

describe('columnKeys', () => {
  it('uses names, numbering repeated names so every key is unique', () => {
    expect(columnKeys(['a', 'b', 'a', 'a'])).toEqual(['a', 'b', 'a#2', 'a#3']);
  });
});

describe('resolveColumns', () => {
  it('shows every column in natural order without a layout', () => {
    expect(resolveColumns(EMPTY_COLUMN_LAYOUT, KEYS)).toEqual({ visible: [0, 1, 2, 3], pinnedCount: 0, hiddenCount: 0 });
  });

  it('applies order, then hides, and puts pinned columns first', () => {
    const view = resolveColumns(layout({ order: ['created', 'email', 'name', 'id'], hidden: ['name'], pinned: ['id'] }), KEYS);
    expect(view).toEqual({ visible: [0, 3, 2], pinnedCount: 1, hiddenCount: 1 });
  });

  it('ignores keys of columns the table no longer has and appends new columns at the end', () => {
    const view = resolveColumns(layout({ order: ['email', 'gone', 'id'], hidden: ['gone'], pinned: ['gone'] }), KEYS);
    expect(view.visible).toEqual([2, 0, 1, 3]);
    expect(view.hiddenCount).toBe(0);
    expect(view.pinnedCount).toBe(0);
  });

  it('a hidden pinned column is just hidden', () => {
    expect(resolveColumns(layout({ hidden: ['id'], pinned: ['id'] }), KEYS)).toEqual({ visible: [1, 2, 3], pinnedCount: 0, hiddenCount: 1 });
  });
});

describe('reconcileLayout (migration when the table changes)', () => {
  it('forgets dropped columns and keeps new ones at the end of a custom order', () => {
    const stored = layout({ order: ['email', 'old', 'id'], hidden: ['old', 'name'], pinned: ['old'], widths: { old: 90, id: 50 } });
    expect(reconcileLayout(stored, KEYS)).toEqual({
      order: ['email', 'id', 'name', 'created'],
      hidden: ['name'],
      pinned: [],
      widths: { id: 50 },
    });
  });

  it('keeps an empty order empty, so natural order keeps following the table', () => {
    expect(reconcileLayout(layout({ hidden: ['x'] }), KEYS)).toEqual(EMPTY_COLUMN_LAYOUT);
  });

  it('fullOrder fills in missing keys', () => {
    expect(fullOrder(layout({ order: ['created'] }), KEYS)).toEqual(['created', 'id', 'name', 'email']);
  });
});

describe('hide and show', () => {
  it('hides and shows columns without touching the input', () => {
    const start = EMPTY_COLUMN_LAYOUT;
    const hidden = hideColumns(start, KEYS, ['name', 'email']);
    expect(hidden.hidden).toEqual(['name', 'email']);
    expect(start.hidden).toEqual([]);
    expect(setColumnVisible(hidden, KEYS, 'name', true).hidden).toEqual(['email']);
    expect(setColumnVisible(hidden, KEYS, 'id', false).hidden).toEqual(['name', 'email', 'id']);
    expect(showAllColumns(hidden).hidden).toEqual([]);
  });

  it('never hides the last visible column', () => {
    const start = hideColumns(EMPTY_COLUMN_LAYOUT, KEYS, ['id', 'name', 'email']);
    expect(hideColumns(start, KEYS, ['created'])).toBe(start);
    expect(hideColumns(EMPTY_COLUMN_LAYOUT, KEYS, KEYS)).toBe(EMPTY_COLUMN_LAYOUT);
  });
});

describe('pin and unpin', () => {
  it('pins columns to the left and unpins them back into place', () => {
    const pinned = pinColumns(EMPTY_COLUMN_LAYOUT, KEYS, ['email']);
    expect(resolveColumns(pinned, KEYS)).toMatchObject({ visible: [2, 0, 1, 3], pinnedCount: 1 });
    const back = unpinColumns(pinned, KEYS, ['email']);
    expect(resolveColumns(back, KEYS).visible).toEqual([0, 1, 2, 3]);
  });
});

describe('moving columns', () => {
  it('moves a column before or after another', () => {
    const moved = moveColumn(EMPTY_COLUMN_LAYOUT, KEYS, 'created', 'name', 'before');
    expect(resolveColumns(moved, KEYS).visible).toEqual([0, 3, 1, 2]);
    const after = moveColumn(EMPTY_COLUMN_LAYOUT, KEYS, 'id', 'email', 'after');
    expect(resolveColumns(after, KEYS).visible).toEqual([1, 2, 0, 3]);
    expect(moveColumn(EMPTY_COLUMN_LAYOUT, KEYS, 'id', 'id', 'after')).toBe(EMPTY_COLUMN_LAYOUT);
  });

  it('dropping into or out of the pinned area pins or unpins', () => {
    const pinned = pinColumns(EMPTY_COLUMN_LAYOUT, KEYS, ['id']);
    const intoPinned = moveColumn(pinned, KEYS, 'email', 'id', 'after');
    expect(resolveColumns(intoPinned, KEYS)).toMatchObject({ visible: [0, 2, 1, 3], pinnedCount: 2 });
    const outOfPinned = moveColumn(pinned, KEYS, 'id', 'created', 'after');
    expect(resolveColumns(outOfPinned, KEYS)).toMatchObject({ visible: [1, 2, 3, 0], pinnedCount: 0 });
  });

  it('moves by one visible column, skipping hidden ones, within the pinned or unpinned area', () => {
    const hidden = hideColumns(EMPTY_COLUMN_LAYOUT, KEYS, ['name']);
    expect(resolveColumns(moveColumnBy(hidden, KEYS, 'email', -1), KEYS).visible).toEqual([2, 0, 3]);
    expect(resolveColumns(moveColumnBy(hidden, KEYS, 'id', 1), KEYS).visible).toEqual([2, 0, 3]);
    expect(moveColumnBy(hidden, KEYS, 'id', -1)).toBe(hidden);
    const pinned = pinColumns(EMPTY_COLUMN_LAYOUT, KEYS, ['email']);
    expect(canMoveColumn(pinned, KEYS, 'email', 1)).toBe(false);
    expect(canMoveColumn(pinned, KEYS, 'id', -1)).toBe(false);
    expect(canMoveColumn(pinned, KEYS, 'id', 1)).toBe(true);
  });
});

describe('widths', () => {
  it('stores a clamped width per column', () => {
    const next = setColumnWidth(EMPTY_COLUMN_LAYOUT, 'id', 12.4);
    expect(next.widths).toEqual({ id: 40 });
    expect(setColumnWidth(next, 'name', 155.6).widths).toEqual({ id: 40, name: 156 });
  });
});

describe('sanitizeColumnLayout', () => {
  it('returns an empty layout for garbage', () => {
    expect(sanitizeColumnLayout(null)).toEqual(EMPTY_COLUMN_LAYOUT);
    expect(sanitizeColumnLayout('x')).toEqual(EMPTY_COLUMN_LAYOUT);
    expect(isEmptyLayout(sanitizeColumnLayout({ order: 'id', widths: [1] }))).toBe(true);
  });

  it('keeps valid keys and widths, drops duplicates, non-strings, bad numbers and unknown columns', () => {
    const raw = { order: ['id', 'id', 3, '', 'gone'], hidden: ['name'], pinned: ['id'], widths: { id: 5000, name: Number.NaN, email: '9', gone: 80 } };
    expect(sanitizeColumnLayout(raw, KEYS)).toEqual({ order: ['id'], hidden: ['name'], pinned: ['id'], widths: { id: 2000 } });
    expect(sanitizeColumnLayout(raw).order).toEqual(['id', 'gone']);
  });
});

describe('withColumnLayout (host storage)', () => {
  const a = layout({ hidden: ['x'] });
  it('saves a layout as the most recent and removes an empty one', () => {
    const stored = { t1: a, t2: a };
    expect(Object.keys(withColumnLayout(stored, 't1', a))).toEqual(['t2', 't1']);
    expect(withColumnLayout(stored, 't1', EMPTY_COLUMN_LAYOUT)).toEqual({ t2: a });
    expect(stored).toEqual({ t1: a, t2: a });
  });

  it('forgets the oldest tables beyond the limit', () => {
    const stored = { t1: a, t2: a, t3: a };
    expect(Object.keys(withColumnLayout(stored, 't4', a, 3))).toEqual(['t2', 't3', 't4']);
  });
});
