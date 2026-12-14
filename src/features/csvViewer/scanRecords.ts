/** Finds where every record of a CSV file starts, without creating text for any of them. */

const QUOTE = 0x22;
const LF = 0x0a;
const CR = 0x0d;
/** Bytes scanned before other work in the extension host gets a turn. */
const SLICE_BYTES = 8 * 1024 * 1024;

export interface RecordIndex {
  /** Byte offset of each record. Empty lines are not records. */
  readonly starts: Uint32Array;
  readonly count: number;
  /** Most cells in any record. */
  readonly width: number;
  /** Record whose quote is never closed. From there on, quoted cells are taken to end on their own line. */
  readonly unclosedQuote: number | null;
}

export interface ScanControl {
  /** Checked between slices; true ends the scan with null. */
  readonly cancelled: () => boolean;
  readonly sliceBytes?: number;
}

const otherWork = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class Scanner {
  private starts = new Uint32Array(1024);
  private count = 0;
  private width = 0;
  private at = 0;
  /** Start of the current record; -1 between records. */
  private record = -1;
  private cells = 1;
  private cellStart = true;
  /** Where the open quoted cell began; -1 outside quotes. */
  private quoteAt = -1;
  private unclosedQuote: number | null = null;

  constructor(
    private readonly bytes: Buffer,
    private readonly delimiter: number,
  ) {}

  /** Scans to about `limit`; true at the end of the file. */
  advance(limit: number): boolean {
    const { bytes, delimiter } = this;
    while (this.at < limit) {
      if (this.quoteAt !== -1) {
        this.closeQuote();
        continue;
      }
      let { at, cellStart } = this;
      for (; at < limit; at++) {
        const byte = bytes[at];
        if (byte === LF || byte === CR) {
          this.endRecord();
          cellStart = true;
          continue;
        }
        if (this.record === -1) {
          this.record = at;
          this.cells = 1;
        }
        if (byte === delimiter) {
          this.cells++;
          cellStart = true;
        } else if (byte === QUOTE && cellStart) {
          this.quoteAt = at;
          cellStart = false;
          at++;
          break;
        } else {
          cellStart = false;
        }
      }
      this.at = at;
      this.cellStart = cellStart;
    }
    return this.at >= bytes.length && this.quoteAt === -1;
  }

  /** Skips to the end of the quoted cell. A quote that is never closed is an ordinary character. */
  private closeQuote(): void {
    const { bytes } = this;
    const lineEnd = this.unclosedQuote === null ? bytes.length : this.lineEnd(this.at);
    let at = bytes.indexOf(QUOTE, this.at);
    while (at !== -1 && at < lineEnd && bytes[at + 1] === QUOTE) at = bytes.indexOf(QUOTE, at + 2);
    if (at === -1 || at >= lineEnd) {
      this.unclosedQuote ??= this.count;
      this.at = this.quoteAt + 1;
    } else {
      this.at = at + 1;
    }
    this.quoteAt = -1;
  }

  private lineEnd(from: number): number {
    for (let at = from; at < this.bytes.length; at++) {
      if (this.bytes[at] === LF || this.bytes[at] === CR) return at;
    }
    return this.bytes.length;
  }

  private endRecord(): void {
    if (this.record === -1) return;
    if (this.count === this.starts.length) {
      const larger = new Uint32Array(this.starts.length * 2);
      larger.set(this.starts);
      this.starts = larger;
    }
    this.starts[this.count++] = this.record;
    this.width = Math.max(this.width, this.cells);
    this.record = -1;
  }

  finish(): RecordIndex {
    this.endRecord();
    return { starts: this.starts.slice(0, this.count), count: this.count, width: this.width, unclosedQuote: this.unclosedQuote };
  }
}

/** `delimiter` is one ASCII character. */
export async function scanRecords(bytes: Buffer, delimiter: string, control: ScanControl): Promise<RecordIndex | null> {
  const slice = control.sliceBytes ?? SLICE_BYTES;
  const scanner = new Scanner(bytes, delimiter.charCodeAt(0));
  for (let limit = slice; ; limit += slice) {
    if (scanner.advance(Math.min(limit, bytes.length))) return scanner.finish();
    await otherWork();
    if (control.cancelled()) return null;
  }
}
