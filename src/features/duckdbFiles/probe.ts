/** Reads what the page needs from a file before DuckDB is loaded or a connection is opened. */
import { constants } from 'node:fs';
import { access, open, stat } from 'node:fs/promises';
import { dataFileFormat } from '../../shared/duckdbFiles';
import type { OpenedFile } from '../openedFiles/fileOverview';
import { checkFile, HEAD_BYTES, TAIL_BYTES, type FileCheck } from './fileCheck';

export interface FileProbe {
  readonly check: FileCheck;
  readonly file: OpenedFile;
}

/** Throws the file system's error (missing, no permission, …). */
export async function probeFile(path: string): Promise<FileProbe> {
  const info = await stat(path);
  if (!info.isFile()) throw Object.assign(new Error(`Not a file: ${path}`), { code: 'EISDIR' });
  const isParquet = dataFileFormat(path) === 'parquet';
  const writable = await access(path, constants.W_OK).then(
    () => true,
    () => false,
  );
  const file: OpenedFile = {
    sizeBytes: info.size,
    // A Parquet file is read anew by every query. A database stays open, so it matters only when another file took its place.
    contentKey: isParquet ? '' : `${info.dev}:${info.ino}`,
    readOnly: !isParquet && !writable,
  };
  const handle = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (isParquet || error.code !== 'EBUSY') throw error;
    return undefined;
  });
  // On Windows, nobody else can read a database that DuckDB has open. If that is not this window, opening it explains.
  if (!handle) return { check: { kind: 'database' }, file };
  try {
    const read = async (length: number, position: number): Promise<Uint8Array> => {
      const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, position);
      return buffer.subarray(0, bytesRead);
    };
    const head = await read(HEAD_BYTES, 0);
    const tail = await read(TAIL_BYTES, Math.max(0, info.size - TAIL_BYTES));
    return { check: checkFile(isParquet, { head, tail, size: info.size }), file };
  } finally {
    await handle.close();
  }
}
