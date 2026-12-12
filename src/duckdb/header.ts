/** Recognises a DuckDB database by its header: a checksum of 8 bytes, then "DUCK". */
const MAGIC = 'DUCK';
const MAGIC_OFFSET = 8;

export const DUCKDB_HEADER_BYTES = MAGIC_OFFSET + MAGIC.length;

export function isDuckDbHeader(bytes: Uint8Array): boolean {
  return bytes.length >= DUCKDB_HEADER_BYTES && [...MAGIC].every((char, i) => bytes[MAGIC_OFFSET + i] === char.charCodeAt(0));
}
