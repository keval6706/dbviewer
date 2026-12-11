import type { CellValue, RowSink } from '../shared/types';

/** Pauses and resumes the driver's socket, so rows stop arriving while the sink catches up. */
export interface FlowControl {
  pause(): void;
  resume(): void;
}

/**
 * Hands streamed rows to a RowSink in order. When the sink returns a promise (its buffer is full)
 * the driver is paused until every pending write settles, which keeps memory bounded however fast
 * the server sends. The first sink failure is kept, `onFailure` is told once (to stop the query),
 * and later rows are dropped.
 */
export class RowFeeder {
  private columnsSent = false;
  private pending = 0;
  private paused = false;
  private failure: unknown;
  private readonly waiting = new Set<Promise<void>>();
  private count = 0;

  constructor(
    private readonly sink: RowSink,
    private readonly flow: FlowControl,
    private readonly onFailure: () => void,
  ) {}

  /** Rows handed to the sink so far. */
  get rows(): number {
    return this.count;
  }

  get failed(): boolean {
    return this.failure !== undefined;
  }

  columns(names: readonly string[]): void {
    if (this.columnsSent || this.failed) return;
    this.columnsSent = true;
    this.track(() => this.sink.columns(names));
  }

  row(names: readonly string[], cells: readonly CellValue[]): void {
    if (this.failed) return;
    this.columns(names);
    this.count += 1;
    this.track(() => this.sink.row(cells));
  }

  /** Waits for every pending write; rethrows the sink's failure, if any. */
  async finish(names: readonly string[]): Promise<void> {
    if (names.length > 0) this.columns(names);
    await Promise.all([...this.waiting]);
    if (this.paused) {
      this.paused = false;
      this.flow.resume();
    }
    if (this.failed) {
      throw this.failure instanceof Error ? this.failure : new Error(String(this.failure));
    }
  }

  private track(write: () => void | Promise<void>): void {
    let result: void | Promise<void>;
    try {
      result = write();
    } catch (error) {
      this.fail(error);
      return;
    }
    if (!(result instanceof Promise)) return;
    this.pending += 1;
    if (!this.paused) {
      this.paused = true;
      this.flow.pause();
    }
    const settled: Promise<void> = result.then(
      () => this.settle(settled),
      (error: unknown) => {
        this.fail(error);
        this.settle(settled);
      },
    );
    this.waiting.add(settled);
  }

  private settle(done: Promise<void>): void {
    this.waiting.delete(done);
    this.pending -= 1;
    if (this.pending === 0 && this.paused) {
      this.paused = false;
      this.flow.resume();
    }
  }

  private fail(error: unknown): void {
    if (this.failed) return;
    this.failure = error ?? new Error('Writing the rows failed.');
    this.onFailure();
  }
}
