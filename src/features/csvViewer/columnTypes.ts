/** Guesses what the columns hold, to align, color and sort them. */

/** Names that the grid knows from databases. */
export type CsvColumnType = 'integer' | 'decimal' | 'boolean' | 'date' | 'datetime';

const INTEGER = /^-?(?:0|[1-9]\d*)$/;
/** Numbers with leading zeros (post codes, phone numbers) are text. */
const DECIMAL = /^-?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const BOOLEAN = /^(?:true|false)$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?(?:Z|UTC|[+-]\d{2}(?::?\d{2})?))?$/;

/** From narrow to wide: a column gets the first type that fits all its values. */
const TYPES: readonly (readonly [CsvColumnType, RegExp])[] = [
  ['integer', INTEGER],
  ['decimal', DECIMAL],
  ['boolean', BOOLEAN],
  ['date', DATE],
  ['datetime', DATETIME],
];

/** One entry per column; undefined for text and for columns without values. */
export function guessColumnTypes(rows: readonly (readonly string[])[], width: number): (CsvColumnType | undefined)[] {
  return Array.from({ length: width }, (_, column) => {
    const values = rows.map((row) => row[column]?.trim() ?? '').filter((value) => value !== '');
    if (values.length === 0) return undefined;
    return TYPES.find(([, pattern]) => values.every((value) => pattern.test(value)))?.[0];
  });
}

export const isNumeric = (type: string | undefined): boolean => type === 'integer' || type === 'decimal';

/** The number a cell holds, or NaN. */
export function toNumber(cell: string): number {
  const text = cell.trim();
  return DECIMAL.test(text) ? Number(text) : Number.NaN;
}
