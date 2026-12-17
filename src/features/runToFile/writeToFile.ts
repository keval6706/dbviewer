import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../adapters/types';
import { writeAtomically } from '../../export/atomicFile';
import { fileOutput } from '../../export/fileOutput';
import { textWriter, xlsxWriter, type FileFormat, type FileWriter } from '../../export/streamWriters';
import type { CellValue, QueryResult, RowSink } from '../../shared/types';

export interface WriteRequest {
  readonly sql: string;
  readonly params: readonly CellValue[];
  readonly filePath: string;
  readonly format: FileFormat;
  /** Sheet name for workbooks. */
  readonly sheetName: string;
  readonly signal: AbortSignal;
  /** Told the running row count now and then. */
  readonly onProgress?: (rows: number) => void;
}

export interface WriteOutcome {
  readonly rows: number;
  readonly result: QueryResult;
}

/** How often (in rows) progress is reported. */
const PROGRESS_EVERY_ROWS = 1000;

async function openWriter(request: WriteRequest, path: string): Promise<FileWriter> {
  return request.format === 'xlsx' ? xlsxWriter(path, request.sheetName) : textWriter(request.format, fileOutput(path));
}

/** Counts rows on their way to the writer and reports progress. */
function counting(writer: FileWriter, onProgress: ((rows: number) => void) | undefined): RowSink & { readonly count: () => number } {
  let rows = 0;
  return {
    columns: (names) => writer.columns(names),
    row(cells) {
      rows += 1;
      if (rows % PROGRESS_EVERY_ROWS === 0) onProgress?.(rows);
      return writer.row(cells);
    },
    count: () => rows,
  };
}

/**
 * Runs one statement and streams every row (no row limit) into a file. The rows go to a temporary file
 * beside the target, which replaces the target only once the file is complete. On any failure, cancel
 * included, the temporary file is deleted, an existing file at the target is left as it was, and the
 * error is rethrown.
 */
export async function writeQueryToFile(adapter: DatabaseAdapter, request: WriteRequest): Promise<WriteOutcome> {
  return writeAtomically(request.filePath, async (temporary) => {
    const writer = await openWriter(request, temporary);
    const sink = counting(writer, request.onProgress);
    try {
      // No timeout: an export of every row may take long, and the progress notification can cancel it.
      const result = await adapter.query(request.sql, request.params, { maxRows: 0, signal: request.signal, timeoutMs: 0, sink });
      await writer.finish();
      request.onProgress?.(sink.count());
      return { rows: sink.count(), result };
    } catch (error) {
      await writer.abort();
      throw error;
    }
  });
}

/** A session name of its own, so a long export does not hold up the editor's shared session. */
export function exportChannel(): string {
  return `export-${randomUUID()}`;
}
