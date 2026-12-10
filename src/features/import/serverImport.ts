/**
 * PostgreSQL and MySQL imports on a session of their own: BEGIN, one savepoint per batch, COMMIT.
 * A failed batch is rolled back to its savepoint and retried row by row to find the bad rows,
 * which are then skipped or reported (and everything rolled back), depending on the options.
 */
import type { DatabaseAdapter } from '../../adapters/types';
import type { ImportSummary } from '../../shared/importProtocol';
import type { CellValue, SqlStatement } from '../../shared/types';
import { buildDeleteAll } from './batching';
import { CancelledError, failureMessage, ImportTally, InsertBuilder, throwIfCancelled, type ImportHooks, type ImportJob } from './job';

class RowFailed extends Error {
  constructor(readonly row: number, readonly cause: unknown) {
    super('row failed');
  }
}

class ServerImport {
  private readonly builder: InsertBuilder;
  private readonly tally = new ImportTally();
  private committedBatches = 0;
  /** Rows inserted as of the last COMMIT, which survive a later failure. */
  private committedRows = 0;

  constructor(
    private readonly adapter: DatabaseAdapter,
    private readonly job: ImportJob,
    private readonly hooks: ImportHooks,
  ) {
    this.builder = new InsertBuilder(job);
  }

  private async exec(sql: string, params: readonly CellValue[] = []): Promise<number | null> {
    const result = await this.adapter.query(sql, params, { maxRows: 1, signal: this.hooks.signal });
    return result.affectedRows;
  }

  private begin(): Promise<unknown> {
    return this.exec(this.job.dialect === 'mysql' ? 'START TRANSACTION' : 'BEGIN');
  }

  private async execAll(statements: readonly SqlStatement[]): Promise<void> {
    for (const statement of statements) {
      await this.exec(statement.sql, statement.params);
    }
  }

  /** Inserts rows [start, end); on failure finds the failing rows one at a time. */
  private async batch(start: number, end: number): Promise<void> {
    await this.exec('SAVEPOINT ds_import_batch');
    try {
      await this.execAll(this.builder.statements(start, end));
      await this.exec('RELEASE SAVEPOINT ds_import_batch');
      this.tally.inserted += end - start;
      return;
    } catch (error) {
      throwIfCancelled(this.hooks.signal);
      await this.exec('ROLLBACK TO SAVEPOINT ds_import_batch');
    }
    for (let i = start; i < end; i++) {
      await this.row(i);
    }
    await this.exec('RELEASE SAVEPOINT ds_import_batch');
  }

  private async row(index: number): Promise<void> {
    await this.exec('SAVEPOINT ds_import_row');
    try {
      await this.execAll(this.builder.statements(index, index + 1));
      await this.exec('RELEASE SAVEPOINT ds_import_row');
      this.tally.inserted++;
    } catch (error) {
      throwIfCancelled(this.hooks.signal);
      await this.exec('ROLLBACK TO SAVEPOINT ds_import_row');
      if (this.job.options.onError === 'stop') throw new RowFailed(index + 1, error);
      this.tally.skipped++;
      this.tally.addError(index + 1, error);
    }
  }

  async run(): Promise<ImportSummary> {
    const total = this.job.rows.length;
    let open = false;
    try {
      await this.begin();
      open = true;
      if (this.job.options.mode === 'replace') {
        this.tally.deleted = await this.exec(buildDeleteAll(this.job.dialect, this.job.table));
      }
      for (const { start, end } of this.builder.ranges()) {
        throwIfCancelled(this.hooks.signal);
        await this.batch(start, end);
        this.tally.processed = end;
        if (this.job.options.commitPerBatch && end < total) {
          await this.exec('COMMIT');
          this.committedBatches++;
          this.committedRows = this.tally.inserted;
          await this.begin();
        }
        this.hooks.onProgress(this.tally.progress(total));
      }
      await this.exec('COMMIT');
      open = false;
      return this.tally.summary('completed', this.doneMessage());
    } catch (error) {
      if (open) await this.rollback();
      return this.failed(error);
    }
  }

  private doneMessage(): string {
    const skipped = this.tally.skipped ? `, skipped ${this.tally.skipped}` : '';
    return `Imported ${this.tally.inserted} row(s)${skipped}.`;
  }

  private async rollback(): Promise<void> {
    // The query that was cancelled has finished by now, so the session accepts ROLLBACK.
    await this.adapter.query('ROLLBACK', [], { maxRows: 1 }).catch(() => undefined);
  }

  private failed(error: unknown): ImportSummary {
    const kept = this.committedBatches > 0;
    this.tally.inserted = this.committedRows;
    if (!kept) {
      this.tally.deleted = null;
    }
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

/** Runs the import on `adapter`, which should be a session used only by this import. */
export function runServerImport(adapter: DatabaseAdapter, job: ImportJob, hooks: ImportHooks): Promise<ImportSummary> {
  return new ServerImport(adapter, job, hooks).run();
}
