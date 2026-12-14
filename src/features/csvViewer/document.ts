/** A CSV file held in memory: where its rows are, and the cells of any row. No VS Code APIs, so it is unit-tested directly. */
import type { CsvOptions } from '../../shared/csvViewerProtocol';
import { uniqueColumnNames } from '../import/parse';
import { guessColumnTypes, type CsvColumnType } from './columnTypes';
import { CsvParser, detectDelimiter, type RowFormat } from './csvParser';
import { looksBinary, type TextBytes } from './encoding';
import { scanRecords, type RecordIndex, type ScanControl } from './scanRecords';

const SAMPLE_BYTES = 64 * 1024;
const SAMPLE_ROWS = 1000;
/** More columns than this would make the page slow, and nobody reads them. */
export const MAX_COLUMNS = 500;

export class CsvFormatError extends Error {}

export class CsvDocument {
  /** Columns shown: at most MAX_COLUMNS. */
  readonly columns: readonly string[];
  readonly columnTypes: readonly (CsvColumnType | undefined)[];
  readonly rowCount: number;
  private readonly firstRow: number;

  private constructor(
    private readonly text: TextBytes,
    private readonly parser: CsvParser,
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
    const newline: RowFormat['newline'] = text.bytes.includes('\n') || !text.bytes.includes('\r') ? '\n' : '\r';
    const sample = (): string => text.decode(text.bytes, 0, Math.min(SAMPLE_BYTES, text.bytes.length));
    const delimiter = options.delimiter === 'auto' ? detectDelimiter(sample(), newline) : options.delimiter;
    const parser = new CsvParser({ delimiter, newline });
    const index = await scanRecords(text, parser, newline, control);
    return index && new CsvDocument(text, parser, index, options, delimiter);
  }

  get totalColumns(): number {
    return this.index.width;
  }

  get encoding(): string {
    return this.text.encoding;
  }

  /** First data row (starting at 1, as shown) whose quotes are wrong; 0 for the header. */
  get badQuotesRow(): number | null {
    const { badQuotes } = this.index;
    return badQuotes === null ? null : badQuotes - this.firstRow + 1;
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
    return this.parser.cells(this.recordText(index));
  }

  private recordText(index: number): string {
    const { starts, count } = this.index;
    const end = index + 1 < count ? starts[index + 1] : this.text.bytes.length;
    return this.text.decode(this.text.bytes, starts[index], end);
  }
}

