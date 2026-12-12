import { stat } from 'node:fs/promises';
import type { DatabaseAdapter } from '../../adapters/types';
import { writeAtomically } from '../../export/atomicFile';
import type { CellValue } from '../../shared/types';
import type { WriteOutcome } from './writeToFile';

export interface ParquetRequest {
  readonly sql: string;
  readonly params: readonly CellValue[];
  readonly filePath: string;
  readonly signal: AbortSignal;
  /** Told the size of the file now and then; DuckDB does not report rows while it writes. */
  readonly onProgress?: (bytes: number) => void;
}

const PROGRESS_EVERY_MS = 500;

/** Writes the whole result with DuckDB to a file beside the target, then puts it in place. */
export async function writeQueryToParquet(adapter: DatabaseAdapter, request: ParquetRequest): Promise<WriteOutcome> {
  if (!adapter.writeParquet) throw new Error('Parquet files can be written from DuckDB connections only.');
  const { sql, params, filePath, signal, onProgress } = request;
  const started = performance.now();
  const rows = await writeAtomically(filePath, async (temporary) => {
    const size = async (): Promise<void> => onProgress?.((await stat(temporary)).size);
    // The file appears only once DuckDB has rows to write.
    const timer = setInterval(() => void size().catch(() => undefined), PROGRESS_EVERY_MS);
    try {
      return await adapter.writeParquet!(sql, params, temporary, signal);
    } finally {
      clearInterval(timer);
    }
  });
  return { rows, result: { sql, columns: [], rows: [], affectedRows: rows, truncated: false, durationMs: performance.now() - started } };
}
