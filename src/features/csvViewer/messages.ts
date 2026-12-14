/** Checks what the page sends before it is used. */
import { type CsvOptions, type CsvQuery, MAX_SEARCH_LENGTH } from '../../shared/csvViewerProtocol';

const DELIMITERS: ReadonlySet<unknown> = new Set(['auto', ',', ';', '\t', '|']);

const fields = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export function readOptions(value: unknown): CsvOptions | undefined {
  const { hasHeader, delimiter } = fields(value);
  return typeof hasHeader === 'boolean' && DELIMITERS.has(delimiter) ? { hasHeader, delimiter: delimiter as CsvOptions['delimiter'] } : undefined;
}

/** `columns` is the number of columns the file has now. */
export function readQuery(value: unknown, columns: number): CsvQuery | undefined {
  const { offset, search, sort } = fields(value);
  if (!Number.isSafeInteger(offset) || (offset as number) < 0 || typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) return undefined;
  const base = { offset: offset as number, search };
  if (sort === null) return { ...base, sort: null };
  const { column, descending } = fields(sort);
  if (!Number.isInteger(column) || (column as number) < 0 || (column as number) >= columns || typeof descending !== 'boolean') return undefined;
  return { ...base, sort: { column: column as number, descending } };
}
