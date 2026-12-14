/** Papa Parse, set up for reading a file piece by piece. All knowledge of the CSV format is in the library. */
import Papa from 'papaparse';

/** The separators the viewer offers, and looks for. */
const DELIMITERS = [',', '\t', ';', '|'];

export interface RowFormat {
  readonly delimiter: string;
  /** '\n' also stands for '\r\n', so that files that mix them can be read. */
  readonly newline: '\n' | '\r';
}

interface RowResult {
  readonly data: string[][];
  readonly errors: readonly { readonly code: string }[];
  readonly meta: { readonly cursor: number };
}

/** Papa's parser of one piece of text, which its type definitions leave out. */
interface PapaParser {
  parse(text: string, baseIndex: number, ignoreLastRow: boolean): RowResult;
  abort(): void;
}
interface PapaParserConfig extends RowFormat {
  /** Splits without looking at quotes. */
  readonly fastMode?: true;
  readonly preview?: number;
  readonly step?: (row: RowResult) => void;
}
const { Parser } = Papa as unknown as { readonly Parser: new (config: PapaParserConfig) => PapaParser };

/** The separator used in the first lines; a comma when there is no telling. */
export function detectDelimiter(sample: string, newline: RowFormat['newline']): string {
  const { meta } = Papa.parse(sample, { preview: 1, newline, skipEmptyLines: true, delimitersToGuess: DELIMITERS });
  return meta.delimiter || DELIMITERS[0];
}

/** With '\n' as the line end, the '\r' of '\r\n' stays behind in the last cell. */
function withoutReturn(cells: string[]): string[] {
  const last = cells.length - 1;
  return cells[last].endsWith('\r') ? [...cells.slice(0, last), cells[last].slice(0, -1)] : cells;
}

export interface PieceResult {
  /** Characters read, up to the end of the last whole row. */
  readonly end: number;
  /** What is wrong with the row after `end`, if anything. */
  readonly problem: 'none' | 'badQuotes' | 'unclosedQuote';
}

export class CsvParser {
  private readonly quoted: PapaParser;
  private readonly plain: PapaParser;

  constructor(private readonly format: RowFormat) {
    this.quoted = new Parser({ ...format, preview: 1 });
    this.plain = new Parser({ ...format, preview: 1, fastMode: true });
  }

  /** The cells of the first row in the text. When its quotes are wrong, the cells show them as they are. */
  cells(text: string): string[] {
    const { data, errors } = this.quoted.parse(text, 0, false);
    return errors.length > 0 ? this.plainCells(text) : withoutReturn(data[0] ?? ['']);
  }

  /** The cells of the first row, with quotes as ordinary characters. */
  plainCells(text: string): string[] {
    return withoutReturn(this.plain.parse(text, 0, false).data[0] ?? ['']);
  }

  /**
   * Finds the rows of a piece of the file, up to the first one whose quotes are wrong. `visit` gets the
   * position after each row and its number of cells, 0 for an empty line. Unless the text is the `last`
   * piece, a row that is not finished at its end is left for the next piece.
   */
  rows(text: string, last: boolean, visit: (end: number, cells: number) => void): PieceResult {
    let end = 0;
    const failures: PieceResult['problem'][] = [];
    const parser = new Parser({
      ...this.format,
      step: ({ data: [cells], errors, meta }) => {
        // An unclosed quote in the last piece comes with a row made of the rest of the file.
        if (errors.length > 0) {
          failures.push(errors.every((error) => error.code === 'MissingQuotes') ? 'unclosedQuote' : 'badQuotes');
          parser.abort();
          return;
        }
        end = meta.cursor;
        visit(end, cells.length === 1 && withoutReturn(cells)[0] === '' ? 0 : cells.length);
      },
    });
    const { errors } = parser.parse(text, 0, !last);
    // Left in the result: errors in a row that is not finished.
    return { end, problem: failures[0] ?? (errors.length > 0 ? 'badQuotes' : 'none') };
  }
}
