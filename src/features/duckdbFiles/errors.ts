/** Turns failures to open a Parquet or DuckDB file into a short message plus the original error text. */
import { errorMessage } from '../../util/errors';
import { fileSystemMessage, type OpenFailure } from '../openedFiles/errors';

const RULES: readonly (readonly [RegExp, string])[] = [
  [/encrypted database/i, 'This DuckDB database is encrypted, and Data Studio cannot open encrypted databases.'],
  [/encrypt/i, 'This Parquet file is encrypted, and Data Studio cannot open encrypted Parquet files.'],
  [/is locked: another program/i, 'The database is open in another program or VS Code window. Close it there and try again.'],
  [/newer version of DuckDB|database file with version|storage version/i, 'This database was written by a version of DuckDB that Data Studio cannot read.'],
  [/already open .* through another connection|attached to another/i, 'The file is already open in this window in another way. See the details below.'],
  [/not available for this system/i, 'DuckDB does not run on this system, so this file cannot be opened.'],
  [/no magic bytes|too small to be|TProtocol|thrift|metadata|corrupt|damaged|not a valid|footer/i, 'The file looks damaged, so it could not be opened.'],
];

export function describeDuckDbFileError(error: unknown): OpenFailure {
  const detail = errorMessage(error);
  const message = fileSystemMessage(error) ?? RULES.find(([pattern]) => pattern.test(detail))?.[1] ?? 'The file could not be opened.';
  return { message, detail };
}
