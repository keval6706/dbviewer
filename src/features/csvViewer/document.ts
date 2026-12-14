/** A CSV file held in memory: where its rows are, and the cells of any row. No VS Code APIs, so it is unit-tested directly. */
import type { CsvOptions } from '../../shared/csvViewerProtocol';
import { uniqueColumnNames } from '../import/parse';
import { guessColumnTypes, type CsvColumnType } from './columnTypes';
import { looksBinary, type TextBytes } from './encoding';
import { scanRecords, type RecordIndex, type ScanControl } from './scanRecords';
import { splitRecord } from './splitRecord';

const SAMPLE_BYTES = 64 * 1024;
const SAMPLE_ROWS = 1000;
/** More columns than this would make the page slow, and nobody reads them. */
export const MAX_COLUMNS = 500;

export class CsvFormatError extends Error {}

const SAMPLE_RECORDS = 100;
const DELIMITERS = [',', '\t', ';', '|'];

/** How well a separator fits: the share of records with the same number of cells, and that number. */
async function fit(text: TextBytes, delimiter: string): Promise<{ readonly delimiter: string; readonly share: number; readonly width: number }> {
  const bytes = text.bytes.subarray(0, SAMPLE_BYTES);
  const index = await scanRecords(bytes, delimiter, { cancelled: () => false });
  const found = index?.count ?? 0;
  // The last record of a sample is usually cut off.
  const count = Math.min(SAMPLE_RECORDS, bytes.length < text.bytes.length && found > 1 ? found - 1 : found);
  const times = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const end = i + 1 < found ? index?.starts[i + 1] : bytes.length;
    const width = splitRecord(text.decode(bytes, index?.starts[i] ?? 0, end ?? 0), delimiter).length;
    times.set(width, (times.get(width) ?? 0) + 1);
  }
  const [width, most] = [...times].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [1, 0];
  return { delimiter, share: width > 1 ? most / count : 0, width };
}

/** The separator that splits the first records into rows of the same length; a comma when there is no telling. */
export async function detectDelimiter(text: TextBytes): Promise<string> {
  const fits = await Promise.all(DELIMITERS.map((delimiter) => fit(text, delimiter)));
  const [best] = [...fits].sort((a, b) => b.share - a.share || b.width - a.width);
  return best.share > 0 ? best.delimiter : DELIMITERS[0];
}

export class CsvDocument {
  /** Columns shown: at most MAX_COLUMNS. */
  readonly columns: readonly string[];
  readonly columnTypes: readonly (CsvColumnType | undefined)[];
  readonly rowCount: number;
  private readonly firstRow: number;

  private constructor(
    private readonly text: TextBytes,
    private readonly index: RecordIndex,
    readonly options: CsvOptions,
    readonly delimiter: string,
  ) {
    this.firstRow = options.hasHeader && index.count > 0 ? 1 : 0;
    this.rowCount = index.count - this.firstRow;
    const width = Math.min(index.width, MAX_COLUMNS);
    const header = this.firstRow ? this.record(0) : [];
    this.columns = uniqueColumnNames(Array.from({ length: width }, (_, i) => header[i] ?? ''));
    const sample = Array.from({ length: Math.min(SAMPLE_ROWS, this.rowCount) }, (_, i) => this.cells(i));
    this.columnTypes = guessColumnTypes(sample, width);
  }

  /** Null when cancelled. Throws CsvFormatError when the bytes are not text. */
  static async open(text: TextBytes, options: CsvOptions, control: ScanControl): Promise<CsvDocument | null> {
    if (looksBinary(text)) throw new CsvFormatError("This file doesn't contain text, although its name says CSV. It may be a spreadsheet or an archive with the wrong name.");
    const delimiter = options.delimiter === 'auto' ? await detectDelimiter(text) : options.delimiter;
    const index = await scanRecords(text.bytes, delimiter, control);
    return index && new CsvDocument(text, index, options, delimiter);
  }

  get totalColumns(): number {
    return this.index.width;
  }

  get encoding(): string {
    return this.text.encoding;
  }

  /** Data row (starting at 1, as shown) whose quote is never closed; 0 for the header. */
  get unclosedQuoteRow(): number | null {
    const { unclosedQuote } = this.index;
    return unclosedQuote === null ? null : unclosedQuote - this.firstRow + 1;
  }

  /** The row as it is in the file, with quotes and separators. */
  rawText(row: number): string {
    return this.recordText(row + this.firstRow);
  }

  /** Every cell of the row, which may have fewer or more than the header. */
  cells(row: number): string[] {
    return this.record(row + this.firstRow);
  }

  private record(index: number): string[] {
    return splitRecord(this.recordText(index), this.delimiter);
  }

  private recordText(index: number): string {
    const { starts, count } = this.index;
    const end = index + 1 < count ? starts[index + 1] : this.text.bytes.length;
    return this.text.decode(this.text.bytes, starts[index], end);
  }
}

