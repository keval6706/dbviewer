/**
 * What an import run needs and reports, shared by the server and SQLite strategies.
 * Free of VS Code APIs so the integration tests can drive it with plain adapters.
 */
import type { ColumnMapping, ImportOptions, ImportProgress, ImportRowError, ImportSummary, RawValue } from '../../shared/importProtocol';
import type { CellValue, ColumnInfo, Dialect, TableRef } from '../../shared/types';
import { errorMessage } from '../../util/errors';
import { batchRanges, buildBatch } from './batching';
import { insertColumns, rowParams } from './mapping';

export interface ImportJob {
  readonly dialect: Dialect;
  readonly table: TableRef;
  readonly tableColumns: readonly ColumnInfo[];
  readonly mapping: ColumnMapping;
  readonly options: ImportOptions;
  readonly rows: readonly (readonly RawValue[])[];
}

export interface ImportHooks {
  readonly signal: AbortSignal;
  readonly onProgress: (progress: ImportProgress) => void;
}

/** Errors listed in the summary; the rest are only counted. */
export const MAX_LISTED_ERRORS = 100;

export class CancelledError extends Error {
  constructor() {
    super('The import was cancelled.');
  }
}

/** Mutable tally for one run; only the runner touches it, and the summary is a frozen copy. */
export class ImportTally {
  inserted = 0;
  skipped = 0;
  processed = 0;
  deleted: number | null = null;
  private readonly errors: ImportRowError[] = [];
  private extra = 0;
  private readonly started = Date.now();

  addError(row: number, error: unknown): void {
    if (this.errors.length < MAX_LISTED_ERRORS) {
      this.errors.push({ row, message: errorMessage(error) });
    } else {
      this.extra++;
    }
  }

  progress(total: number): ImportProgress {
    return { processed: this.processed, total, inserted: this.inserted, skipped: this.skipped };
  }

  summary(status: ImportSummary['status'], message: string): ImportSummary {
    return {
      status,
      inserted: this.inserted,
      skipped: this.skipped,
      deleted: this.deleted,
      errors: [...this.errors],
      moreErrors: this.extra,
      durationMs: Date.now() - this.started,
      message,
    };
  }
}

/** Precomputed pieces for building INSERTs from file rows. */
export class InsertBuilder {
  readonly columnNames: readonly string[];

  constructor(private readonly job: ImportJob) {
    this.columnNames = insertColumns(job.mapping, job.tableColumns).map((c) => c.name);
  }

  params(index: number): CellValue[] {
    return rowParams(this.job.rows[index], this.job.mapping, this.job.tableColumns, this.job.options.emptyAsNull);
  }

  /** INSERTs for file rows [start, end). */
  statements(start: number, end: number) {
    const rows: CellValue[][] = [];
    for (let i = start; i < end; i++) rows.push(this.params(i));
    return buildBatch(this.job.dialect, this.job.table, this.columnNames, rows);
  }

  /** INSERTs for the given file rows, in order. */
  statementsFor(indices: readonly number[]) {
    return indices.length === 0 ? [] : buildBatch(this.job.dialect, this.job.table, this.columnNames, indices.map((i) => this.params(i)));
  }

  ranges() {
    return batchRanges(this.job.rows.length, this.job.options.batchSize);
  }
}

export function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new CancelledError();
}

/** Final message for a run that ended early. */
export function failureMessage(committedSomething: boolean): string {
  return committedSomething
    ? 'Batches committed before the error were kept; later ones were not saved.'
    : 'Nothing was saved: the changes were rolled back.';
}
