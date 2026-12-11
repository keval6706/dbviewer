/** Reads what the overview needs from a file before any connection is opened. */
import { open, stat } from 'node:fs/promises';
import { parseSqliteHeader, SQLITE_HEADER_BYTES, type SqliteHeader } from '../monitor/sqliteHeader';
import { classifyFile, HEADER_PROBE_BYTES, type FileKind } from './fileCheck';

export interface FileProbe {
  readonly kind: FileKind;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  /** The parsed 100-byte header, when the file is a database that long. */
  readonly header: SqliteHeader | null;
}

/** Reads the first bytes of the file. Throws the file system's error (missing, no permission, …). */
export async function probeFile(path: string): Promise<FileProbe> {
  const info = await stat(path);
  if (!info.isFile()) {
    throw Object.assign(new Error(`Not a file: ${path}`), { code: 'EISDIR' });
  }
  const handle = await open(path, 'r');
  try {
    const buffer = new Uint8Array(Math.max(SQLITE_HEADER_BYTES, HEADER_PROBE_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    const kind = classifyFile(bytes, info.size);
    return { kind, sizeBytes: info.size, mtimeMs: info.mtimeMs, header: kind === 'sqlite' ? parseSqliteHeader(bytes) : null };
  } finally {
    await handle.close();
  }
}
