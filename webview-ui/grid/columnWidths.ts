/** Column widths estimated from the header and the values, without measuring the DOM. */
import type { CellValue } from '../../src/shared/types';
import { shortTypeName } from './valueKinds';

export const MIN_AUTO_WIDTH = 60;
export const MAX_INITIAL_WIDTH = 320;
/** "Autofit width" may go wider than the initial sizing, up to this. */
export const MAX_AUTOFIT_WIDTH = 800;
const CHAR_WIDTH = 7.5;
const PADDING = 24;
const SAMPLE = 50;
const AUTOFIT_SAMPLE = 2000;

const text = (value: CellValue | undefined): string => (value === null || value === undefined ? 'NULL' : String(value));

/** Width that fits the column name (and type label) and the longest value, between the bounds. */
export function estimateWidth(name: string, type: string | undefined, values: readonly (CellValue | undefined)[], max: number): number {
  // The header type label is smaller than the name, so it counts for a bit less.
  const header = name.length + (type ? Math.ceil(shortTypeName(type).length * 0.85) + 2 : 0);
  const longest = values.reduce<number>((acc, v) => Math.max(acc, text(v).length), header);
  return Math.min(max, Math.max(MIN_AUTO_WIDTH, longest * CHAR_WIDTH + PADDING));
}

/** First widths of every data column, from the first rows. */
export function initialWidths(
  columns: readonly string[],
  rows: readonly { readonly cells: readonly CellValue[] }[],
  types?: readonly (string | undefined)[],
): number[] {
  const sample = rows.slice(0, SAMPLE);
  return columns.map((name, i) => estimateWidth(name, types?.[i], sample.map((r) => r.cells[i]), MAX_INITIAL_WIDTH));
}

/** "Autofit width": fits the loaded values of one data column. */
export function autofitWidth(
  name: string,
  type: string | undefined,
  rows: readonly { readonly cells: readonly CellValue[] }[],
  col: number,
): number {
  return estimateWidth(name, type, rows.slice(0, AUTOFIT_SAMPLE).map((r) => r.cells[col]), MAX_AUTOFIT_WIDTH);
}
