/**
 * Merge-join of two key-ordered row streams. Pure: cursors can be backed by database pages or arrays.
 * Each row is laid out as [key values..., compared values...], the same layout on both sides.
 */
import type { CellValue } from '../../shared/types';
import { compareKeys, keyText, valuesEqual, type KeyKind, type ValueKind } from './values';

export type Row = readonly CellValue[];

export interface RowCursor {
  /** The next row in key order, or undefined at the end. */
  next(): Promise<Row | undefined>;
  /** True once the cursor stopped early because of the row limit; more rows exist. */
  readonly truncated: boolean;
}

export interface DiffLayout {
  readonly keyKinds: readonly KeyKind[];
  readonly valueKinds: readonly ValueKind[];
}

export interface ChangedRow {
  readonly source: Row;
  readonly target: Row;
  /** Indexes into the compared (non-key) columns whose values differ. */
  readonly changed: readonly number[];
}

export interface DiffResult {
  /** Only in the source. */
  readonly added: readonly Row[];
  /** Only in the target. */
  readonly removed: readonly Row[];
  readonly changed: readonly ChangedRow[];
  readonly same: number;
  readonly sourceRows: number;
  readonly targetRows: number;
  /** One side hit the row limit: results cover keys up to `lastKey` only. */
  readonly truncated: boolean;
  /** Key values of the last row compared; null when nothing was read. */
  readonly lastKey: Row | null;
}

export function arrayCursor(rows: readonly Row[], truncated = false): RowCursor {
  let index = 0;
  return {
    next: async () => (index < rows.length ? rows[index++] : undefined),
    get truncated() {
      return truncated && index >= rows.length;
    },
  };
}

function describeKey(row: Row, count: number): string {
  return `(${row.slice(0, count).map(keyText).join(', ')})`;
}

/**
 * Checks that a stream really is strictly ordered by key. A duplicate means the key is not unique;
 * an out-of-order key means the database ordered differently than we compare, and a merge would be wrong.
 */
export function orderedCursor(cursor: RowCursor, kinds: readonly KeyKind[], side: string): RowCursor & { readonly count: number } {
  let previous: Row | undefined;
  let count = 0;
  return {
    async next() {
      const row = await cursor.next();
      if (row === undefined) return undefined;
      if (previous !== undefined) {
        const order = compareKeys(previous, row, kinds);
        if (order === 0) {
          throw new Error(`The key columns are not unique in the ${side} table: ${describeKey(row, kinds.length)} appears more than once. Choose key columns that identify each row.`);
        }
        if (order > 0) {
          throw new Error(`The ${side} table returned keys out of order near ${describeKey(row, kinds.length)}. Compare cannot continue; choose different key columns.`);
        }
      }
      previous = row;
      count += 1;
      return row;
    },
    get truncated() {
      return cursor.truncated;
    },
    get count() {
      return count;
    },
  };
}

/** Indexes of compared columns that differ between two rows with the same key. */
export function changedColumns(source: Row, target: Row, layout: DiffLayout): number[] {
  const offset = layout.keyKinds.length;
  const changed: number[] = [];
  layout.valueKinds.forEach((kind, i) => {
    if (!valuesEqual(source[offset + i] ?? null, target[offset + i] ?? null, kind)) changed.push(i);
  });
  return changed;
}

interface Accumulator {
  readonly added: Row[];
  readonly removed: Row[];
  readonly changed: ChangedRow[];
  same: number;
  lastKey: Row | null;
}

/** Classifies every row of both streams by key. Stops early, marked truncated, when a side hits its row limit. */
export async function mergeDiff(source: RowCursor, target: RowCursor, layout: DiffLayout, signal?: AbortSignal): Promise<DiffResult> {
  const src = orderedCursor(source, layout.keyKinds, 'source');
  const tgt = orderedCursor(target, layout.keyKinds, 'target');
  const acc: Accumulator = { added: [], removed: [], changed: [], same: 0, lastKey: null };
  const keyCount = layout.keyKinds.length;
  let s = await src.next();
  let t = await tgt.next();
  while (s !== undefined && t !== undefined) {
    signal?.throwIfAborted();
    const order = compareKeys(s, t, layout.keyKinds);
    if (order < 0) {
      acc.added.push(s);
      acc.lastKey = s.slice(0, keyCount);
      s = await src.next();
    } else if (order > 0) {
      acc.removed.push(t);
      acc.lastKey = t.slice(0, keyCount);
      t = await tgt.next();
    } else {
      const changed = changedColumns(s, t, layout);
      if (changed.length) acc.changed.push({ source: s, target: t, changed });
      else acc.same += 1;
      acc.lastKey = s.slice(0, keyCount);
      s = await src.next();
      t = await tgt.next();
    }
  }
  // A side that ended only because of the row limit still has unseen rows, so the other
  // side's remaining rows cannot be classified: stop here and report a partial compare.
  const truncated = (s === undefined && src.truncated) || (t === undefined && tgt.truncated);
  if (!truncated) {
    await drain(s, src, acc.added, acc, keyCount, signal);
    await drain(t, tgt, acc.removed, acc, keyCount, signal);
  }
  return {
    added: acc.added,
    removed: acc.removed,
    changed: acc.changed,
    same: acc.same,
    sourceRows: src.count,
    targetRows: tgt.count,
    truncated: truncated || src.truncated || tgt.truncated,
    lastKey: acc.lastKey,
  };
}

async function drain(first: Row | undefined, cursor: RowCursor, into: Row[], acc: Accumulator, keyCount: number, signal?: AbortSignal): Promise<void> {
  let row = first;
  while (row !== undefined) {
    signal?.throwIfAborted();
    into.push(row);
    acc.lastKey = row.slice(0, keyCount);
    row = await cursor.next();
  }
}
