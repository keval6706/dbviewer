/**
 * SQLite imports. The SQLite adapter keeps the database in memory and saves the file after each
 * transaction, and an open BEGIN cannot span separate queries, so each transaction is one
 * executeInTransaction call. To find which row fails without saving anything, a "probe" runs rows
 * followed by a statement that always fails, which forces a rollback; whether the error is the
 * probe's own tells whether the rows before it were fine.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../adapters/types';
import type { ImportSummary } from '../../shared/importProtocol';
import type { SqlStatement } from '../../shared/types';
import { errorMessage } from '../../util/errors';
import { buildDeleteAll } from './batching';
import { CancelledError, failureMessage, ImportTally, InsertBuilder, throwIfCancelled, type ImportHooks, type ImportJob } from './job';

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start }, (_, i) => start + i);
}

class RowFailed extends Error {
  constructor(readonly row: number, readonly cause: unknown) {
    super('row failed');
  }
}

class SqliteImport {
  private readonly builder: InsertBuilder;
  private readonly tally = new ImportTally();
  private readonly probeTable = `ds_import_probe_${randomUUID().replaceAll('-', '')}`;
  private committed = 0;

  constructor(
    private readonly adapter: DatabaseAdapter,
    private readonly job: ImportJob,
    private readonly hooks: ImportHooks,
  ) {
    this.builder = new InsertBuilder(job);
  }

  /** Statements that run before the rows of the first transaction. */
  private prefix(first: boolean): SqlStatement[] {
    return first && this.job.options.mode === 'replace' ? [{ sql: buildDeleteAll('sqlite', this.job.table), params: [] }] : [];
  }

  /** Runs statements and always rolls back. Returns the error they caused, or null if they all ran. */
  private async probe(statements: readonly SqlStatement[]): Promise<unknown> {
    try {
      await this.adapter.executeInTransaction([...statements, { sql: `SELECT 1 FROM "${this.probeTable}"`, params: [] }]);
    } catch (error) {
      return errorMessage(error).includes(this.probeTable) ? null : error;
    }
    throw new Error('Could not check the rows safely, so the import was stopped.');
  }

  /**
   * Given that `good` + rows[from, end) fails, returns the first row index whose addition
   * makes it fail, and that failure.
   */
  private async firstFailing(base: readonly SqlStatement[], good: readonly number[], from: number, end: number, failure: unknown) {
    let lo = from;
    let hi = end - 1;
    let error = failure;
    while (lo < hi) {
      throwIfCancelled(this.hooks.signal);
      const mid = (lo + hi) >> 1;
      const result = await this.probe([...base, ...this.builder.statementsFor([...good, ...range(from, mid + 1)])]);
      if (result) {
        hi = mid;
        error = result;
      } else {
        lo = mid + 1;
      }
    }
    return { index: lo, error };
  }

  /** Commits rows [start, end); on failure skips the bad rows or throws RowFailed. */
  private async transaction(start: number, end: number, first: boolean): Promise<void> {
    const base = this.prefix(first);
    let failure: unknown;
    try {
      const affected = await this.adapter.executeInTransaction([...base, ...this.builder.statements(start, end)]);
      this.record(affected, end - start, first);
      return;
    } catch (error) {
      failure = error;
    }
    const good: number[] = [];
    let from = start;
    while (failure) {
      const bad = await this.firstFailing(base, good, from, end, failure);
      if (this.job.options.onError === 'stop') throw new RowFailed(bad.index + 1, bad.error);
      this.tally.skipped++;
      this.tally.addError(bad.index + 1, bad.error);
      good.push(...range(from, bad.index));
      from = bad.index + 1;
      failure = from < end ? await this.probe([...base, ...this.builder.statementsFor([...good, ...range(from, end)])]) : null;
    }
    good.push(...range(from, end));
    const affected = await this.adapter.executeInTransaction([...base, ...this.builder.statementsFor(good)]);
    this.record(affected, good.length, first);
  }

  private record(affected: number, inserted: number, first: boolean): void {
    if (first && this.job.options.mode === 'replace') this.tally.deleted = affected - inserted;
    this.tally.inserted += inserted;
    this.committed++;
  }

  async run(): Promise<ImportSummary> {
    const total = this.job.rows.length;
    // One transaction for everything unless rows may be skipped or the user asked for per-batch commits.
    const single = !this.job.options.commitPerBatch && this.job.options.onError === 'stop';
    const ranges = single ? [{ start: 0, end: total }] : this.builder.ranges();
    try {
      if (ranges.length === 0) ranges.push({ start: 0, end: 0 });
      for (const [i, { start, end }] of ranges.entries()) {
        throwIfCancelled(this.hooks.signal);
        await this.runRange(start, end, i === 0);
        this.tally.processed = end;
        this.hooks.onProgress(this.tally.progress(total));
        await yieldToEventLoop();
      }
      const skipped = this.tally.skipped ? `, skipped ${this.tally.skipped}` : '';
      return this.tally.summary('completed', `Imported ${this.tally.inserted} row(s)${skipped}.`);
    } catch (error) {
      return this.failed(error);
    }
  }

  private async runRange(start: number, end: number, first: boolean): Promise<void> {
    if (start === end) {
      const base = this.prefix(first);
      if (base.length) this.record(await this.adapter.executeInTransaction(base), 0, first);
      return;
    }
    await this.transaction(start, end, first);
  }

  private failed(error: unknown): ImportSummary {
    const kept = this.committed > 0;
    if (!kept) this.tally.deleted = null;
    if (error instanceof CancelledError || this.hooks.signal.aborted) {
      return this.tally.summary('cancelled', `Cancelled. ${failureMessage(kept)}`);
    }
    if (error instanceof RowFailed) {
      this.tally.addError(error.row, error.cause);
      return this.tally.summary('failed', `Row ${error.row} failed. ${failureMessage(kept)}`);
    }
    this.tally.addError(0, error);
    return this.tally.summary('failed', `The import failed. ${failureMessage(kept)}`);
  }
}

export function runSqliteImport(adapter: DatabaseAdapter, job: ImportJob, hooks: ImportHooks): Promise<ImportSummary> {
  return new SqliteImport(adapter, job, hooks).run();
}
