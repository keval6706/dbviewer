/**
 * Reads the 100-byte SQLite file header directly, so file details come from disk
 * rather than from the in-memory copy sql.js works on. See https://www.sqlite.org/fileformat.html
 */

export const SQLITE_MAGIC = 'SQLite format 3\u0000';
export const SQLITE_HEADER_BYTES = 100;

export interface SqliteHeader {
  readonly pageSize: number;
  readonly pageCount: number;
  /** "wal" or "rollback journal". */
  readonly journalMode: string;
  readonly encoding: string;
  readonly userVersion: number;
  /** e.g. "3.45.1"; empty when the header does not record it. */
  readonly sqliteVersion: string;
}

export function isSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE_MAGIC.length) return false;
  for (let i = 0; i < SQLITE_MAGIC.length; i += 1) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

const ENCODINGS: Readonly<Record<number, string>> = { 1: 'UTF-8', 2: 'UTF-16le', 3: 'UTF-16be' };

function versionText(n: number): string {
  if (n <= 0) return '';
  return `${Math.floor(n / 1_000_000)}.${Math.floor(n / 1000) % 1000}.${n % 1000}`;
}

/** Parses the header, or returns null when the bytes are not a SQLite database. */
export function parseSqliteHeader(bytes: Uint8Array): SqliteHeader | null {
  if (bytes.length < SQLITE_HEADER_BYTES || !isSqliteHeader(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPageSize = view.getUint16(16);
  // The value 1 stands for 65536, which does not fit in two bytes.
  const pageSize = rawPageSize === 1 ? 65_536 : rawPageSize;
  const writeVersion = view.getUint8(18);
  return {
    pageSize,
    pageCount: view.getUint32(28),
    journalMode: writeVersion === 2 ? 'wal' : 'rollback journal',
    encoding: ENCODINGS[view.getUint32(56)] ?? 'unknown',
    userVersion: view.getInt32(60),
    sqliteVersion: versionText(view.getUint32(96)),
  };
}
