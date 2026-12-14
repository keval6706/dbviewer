/** Finds where every record of a CSV file starts, so that any of them can be read without keeping them all as text. */
import type { CsvParser, RowFormat } from './csvParser';
import type { TextBytes } from './encoding';

/** Bytes given to the parser at once. */
const PIECE_BYTES = 2 * 1024 * 1024;
/** Time spent before other work in the extension host gets a turn. */
const SLICE_MS = 25;

export interface RecordIndex {
  /** Byte offset of each record. Empty lines are not records. */
  readonly starts: Uint32Array;
  readonly count: number;
  /** Most cells in any record. */
  readonly width: number;
  /** First record whose quotes are wrong. It is one line of the file, with its quotes shown as they are. */
  readonly badQuotes: number | null;
}

export interface ScanControl {
  /** Checked between pieces; true ends the scan with null. */
  readonly cancelled: () => boolean;
  readonly pieceBytes?: number;
}

const otherWork = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class IndexBuilder {
  private starts = new Uint32Array(1024);
  private count = 0;
  private width = 0;
  private badQuotes: number | null = null;

  add(start: number, cells: number): void {
    if (cells === 0) return;
    if (this.count === this.starts.length) {
      const larger = new Uint32Array(this.starts.length * 2);
      larger.set(this.starts);
      this.starts = larger;
    }
    this.starts[this.count++] = start;
    this.width = Math.max(this.width, cells);
  }

  addBadQuotes(start: number, cells: number): void {
    this.badQuotes ??= this.count;
    this.add(start, cells);
  }

  build(): RecordIndex {
    return { starts: this.starts.slice(0, this.count), count: this.count, width: this.width, badQuotes: this.badQuotes };
  }
}

export async function scanRecords(text: TextBytes, parser: CsvParser, newline: RowFormat['newline'], control: ScanControl): Promise<RecordIndex | null> {
  const { bytes } = text;
  const index = new IndexBuilder();
  const largest = control.pieceBytes ?? PIECE_BYTES;
  /** The end of the line that the byte before `from` is in, or a later one. */
  const lineEnd = (from: number): number => {
    const end = from < bytes.length ? bytes.indexOf(newline, from) : -1;
    return end === -1 ? bytes.length : end + 1;
  };
  let size = largest;
  let at = 0;
  /** After a quote that is never closed every line is read on its own, or each such quote would mean reading the rest of the file again. */
  let lineByLine = false;
  let sliceEnd = Date.now() + SLICE_MS;
  while (at < bytes.length) {
    // Pieces end with a line, so that no character is cut in two.
    const end = lineEnd(lineByLine ? at : at + size - 1);
    const piece = text.decode(bytes, at, end);
    const lengthOf = piece.length === end - at ? (from: number, to: number) => to - from : (from: number, to: number) => Buffer.byteLength(piece.slice(from, to));
    const start = at;
    let position = 0;
    const { problem } = parser.rows(piece, lineByLine || end === bytes.length, (rowEnd, cells) => {
      index.add(at, cells);
      at += lengthOf(position, rowEnd);
      position = rowEnd;
    });
    if (problem === 'none') {
      // Without a whole row in the piece, only a larger one helps.
      size = at === start ? size * 2 : Math.min(size * 2, largest);
    } else {
      lineByLine ||= problem === 'unclosedQuote';
      const badEnd = lineEnd(at);
      index.addBadQuotes(at, parser.plainCells(text.decode(bytes, at, badEnd)).length);
      at = badEnd;
      // The next rows are often like this one, and the parser looks for the end of a quote in all it gets.
      size = 1;
    }
    if (Date.now() > sliceEnd) {
      await otherWork();
      if (control.cancelled()) return null;
      sliceEnd = Date.now() + SLICE_MS;
    }
  }
  return control.cancelled() ? null : index.build();
}
