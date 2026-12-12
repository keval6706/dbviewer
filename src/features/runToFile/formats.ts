/** Formats "Run Query to File" offers for a connection. */
import { FILE_FORMATS, formatFromPath, type FileFormat } from '../../export/streamWriters';
import type { Dialect } from '../../shared/types';

/** Parquet is written by DuckDB itself, the others by Data Studio from the streamed rows. */
export type ExportFormat = FileFormat | 'parquet';

export interface ExportFormatInfo {
  readonly format: ExportFormat;
  readonly label: string;
  readonly extension: string;
}

const PARQUET: ExportFormatInfo = { format: 'parquet', label: 'Parquet', extension: 'parquet' };

export function exportFormats(dialect: Dialect): readonly ExportFormatInfo[] {
  return dialect === 'duckdb' ? [PARQUET, ...FILE_FORMATS] : FILE_FORMATS;
}

/** The format named by a command argument, or undefined when it is not one. */
export function exportFormatOf(value: unknown): ExportFormat | undefined {
  return [PARQUET, ...FILE_FORMATS].find((info) => info.format === value)?.format;
}

export function exportFormatFromPath(filePath: string): ExportFormat | undefined {
  return /\.parquet$/i.test(filePath) ? 'parquet' : formatFromPath(filePath);
}
