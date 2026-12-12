/** Tells Parquet, DuckDB and other files apart by their first and last bytes, without the DuckDB engine. */
import { isDuckDbHeader } from '../../duckdb/header';
import type { OtherEditor } from '../../shared/fileOverviewProtocol';
import { isSqliteHeader, SQLITE_MAGIC } from '../monitor/sqliteHeader';

export const HEAD_BYTES = SQLITE_MAGIC.length;
/** A Parquet file ends with the length of its footer (4 bytes) and a mark (4 bytes). */
export const TAIL_BYTES = 8;

const MARK_BYTES = 4;
const PARQUET_MARK = 'PAR1';
/** The mark of a file whose footer is encrypted too. */
const ENCRYPTED_MARK = 'PARE';

export type FileProblem = 'empty' | 'encrypted' | 'cutOff' | 'damaged' | 'notParquet' | 'notDuckDb' | 'sqlite';
export type FileCheck = { readonly kind: 'parquet' | 'database' } | { readonly kind: 'problem'; readonly problem: FileProblem };

export interface FileEnds {
  readonly head: Uint8Array;
  readonly tail: Uint8Array;
  readonly size: number;
}

const problem = (name: FileProblem): FileCheck => ({ kind: 'problem', problem: name });

const markOf = (bytes: Uint8Array): string => (bytes.length < MARK_BYTES ? '' : String.fromCharCode(...bytes));

function checkParquet({ head, tail, size }: FileEnds): FileCheck {
  const first = markOf(head.subarray(0, MARK_BYTES));
  const last = markOf(tail.subarray(-MARK_BYTES));
  if (first === ENCRYPTED_MARK || last === ENCRYPTED_MARK) return problem('encrypted');
  if (last !== PARQUET_MARK) return problem(first === PARQUET_MARK ? 'cutOff' : 'notParquet');
  if (tail.length < TAIL_BYTES || size < MARK_BYTES + TAIL_BYTES) return problem('cutOff');
  const footerLength = new DataView(tail.buffer, tail.byteOffset + tail.length - TAIL_BYTES, MARK_BYTES).getUint32(0, true);
  return footerLength === 0 || footerLength + MARK_BYTES + TAIL_BYTES > size ? problem('damaged') : { kind: 'parquet' };
}

export function checkFile(isParquet: boolean, ends: FileEnds): FileCheck {
  if (ends.size === 0) return problem('empty');
  if (isParquet) return checkParquet(ends);
  if (isDuckDbHeader(ends.head)) return { kind: 'database' };
  return problem(isSqliteHeader(ends.head) ? 'sqlite' : 'notDuckDb');
}

const MESSAGES: Readonly<Record<FileProblem, string>> = {
  empty: 'This file is empty.',
  encrypted: 'This Parquet file is encrypted, and Data Studio cannot open encrypted Parquet files.',
  cutOff: 'This Parquet file is incomplete: its end is missing. It may still be being written, or a copy or download stopped early.',
  damaged: 'This Parquet file is damaged: the description of its contents, at the end of the file, cannot be read.',
  notParquet: "This isn't a Parquet file, although its name ends in .parquet.",
  notDuckDb: "This isn't a DuckDB database.",
  sqlite: 'This file is a SQLite database, not a DuckDB database.',
};

export function problemMessage(name: FileProblem): string {
  return MESSAGES[name];
}

/** The editor that can open the file instead. */
export function otherEditorFor(name: FileProblem): OtherEditor | undefined {
  return name === 'sqlite' ? 'sqlite' : undefined;
}
