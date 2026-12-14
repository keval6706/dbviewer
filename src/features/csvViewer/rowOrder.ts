/** Searching and sorting the rows of a CSV file. Both give row indexes, in the order to show them. */
import { isNumeric, toNumber } from './columnTypes';
import { type CsvDocument, MAX_COLUMNS } from './document';

/** Sorting needs one value per row in memory, and a pause for the whole extension host. */
export const MAX_SORT_ROWS = 1_000_000;
/** Time spent before other work in the extension host gets a turn. */
const SLICE_MS = 25;
const ROWS_PER_CHECK = 512;

/** Row indexes; null stands for every row in file order. */
export type RowOrder = Uint32Array | null;

const otherWork = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Calls `visit` for 0 to count - 1 without blocking the extension host; false when cancelled. */
async function forEachRow(count: number, cancelled: () => boolean, visit: (position: number) => void): Promise<boolean> {
  let sliceEnd = Date.now() + SLICE_MS;
  for (let position = 0; position < count; position++) {
    if (position % ROWS_PER_CHECK === 0 && Date.now() > sliceEnd) {
      await otherWork();
      if (cancelled()) return false;
      sliceEnd = Date.now() + SLICE_MS;
    }
    visit(position);
  }
  return !cancelled();
}

/** Rows with `search` in any shown cell, ignoring case. Undefined when cancelled. */
export async function searchRows(document: CsvDocument, search: string, cancelled: () => boolean): Promise<RowOrder | undefined> {
  const needle = search.toLowerCase();
  if (!needle) return null;
  // Quotes are doubled in the file, so the quick look at the raw text would miss them.
  const quick = !needle.includes('"');
  const found: number[] = [];
  const done = await forEachRow(document.rowCount, cancelled, (row) => {
    if (quick && !document.rawText(row).toLowerCase().includes(needle)) return;
    if (document.cells(row).some((cell, column) => column < MAX_COLUMNS && cell.toLowerCase().includes(needle))) found.push(row);
  });
  return done ? Uint32Array.from(found) : undefined;
}

/** Compares text without regard to case and accents. */
const sortKey = (text: string): string => (/^[\x00-\x7f]*$/.test(text) ? text : text.normalize('NFD').replace(/\p{M}+/gu, '')).toLowerCase();

/**
 * Sorts rows by a column: by value when it holds numbers, otherwise as text. Rows with equal values keep
 * their order, and empty cells (in a number column, also text) come last either way. Undefined when cancelled.
 */
export async function sortRows(
  document: CsvDocument,
  rows: RowOrder,
  column: number,
  descending: boolean,
  cancelled: () => boolean,
): Promise<Uint32Array | undefined> {
  const count = rows?.length ?? document.rowCount;
  const rowAt = (position: number): number => (rows ? rows[position] : position);
  const filled: number[] = [];
  const empty: number[] = [];
  const numeric = isNumeric(document.columnTypes[column]);
  const numbers = new Float64Array(numeric ? count : 0);
  const texts: string[] = numeric ? [] : new Array<string>(count);
  const done = await forEachRow(count, cancelled, (position) => {
    const cell = document.cells(rowAt(position))[column] ?? '';
    if (numeric) numbers[position] = toNumber(cell);
    else texts[position] = sortKey(cell.trim());
    (numeric ? Number.isNaN(numbers[position]) : texts[position] === '') ? empty.push(position) : filled.push(position);
  });
  if (!done) return undefined;
  const direction = descending ? -1 : 1;
  const order = Uint32Array.from(filled).sort(
    numeric
      ? (a, b) => (numbers[a] - numbers[b]) * direction || a - b
      : (a, b) => (texts[a] === texts[b] ? a - b : texts[a] < texts[b] ? -direction : direction),
  );
  const sorted = new Uint32Array(count);
  sorted.set(order);
  sorted.set(empty, order.length);
  return sorted.map(rowAt);
}
