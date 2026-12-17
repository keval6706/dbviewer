/** Turns failures to open a database file into a short message plus the original error text. */
import { errorMessage } from '../../util/errors';
import { fileSystemMessage, type OpenFailure } from '../openedFiles/errors';

export type { OpenFailure };

const DAMAGED = /not a (sqlite )?database|malformed|corrupt/i;
const PENDING_WAL = /write-ahead log/i;
const LOCKED = /database is locked|SQLITE_BUSY/i;

/** A user-facing explanation of why the file could not be opened. */
export function describeOpenError(error: unknown): OpenFailure {
  const detail = errorMessage(error);
  const known = fileSystemMessage(error);
  if (known) return { message: known, detail };
  if (PENDING_WAL.test(detail)) {
    return {
      message: 'Another program has changes to this database that are not in the main file yet (they are in its -wal file). Close that program, or checkpoint the database, and refresh.',
      detail,
    };
  }
  if (LOCKED.test(detail)) return { message: 'The database is locked by another program. Close it there and refresh.', detail };
  if (DAMAGED.test(detail)) return { message: 'The file looks damaged, so it could not be opened as a SQLite database.', detail };
  return { message: 'The database could not be opened.', detail };
}
