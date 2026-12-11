/** Turns failures to open a database file into a short message plus the original error text. */
import { errorMessage } from '../../util/errors';

export interface OpenFailure {
  readonly message: string;
  readonly detail: string;
}

const BY_CODE: Readonly<Record<string, string>> = {
  EACCES: "Data Studio doesn't have permission to read this file.",
  EPERM: "Data Studio doesn't have permission to read this file.",
  EBUSY: 'The file is locked by another program. Close it there and refresh.',
  ENOENT: 'The file no longer exists.',
  EISDIR: 'This is a folder, not a database file.',
};

const DAMAGED = /not a (sqlite )?database|malformed|corrupt/i;
const LOCKED = /database is locked|SQLITE_BUSY/i;

/** A user-facing explanation of why the file could not be opened. */
export function describeOpenError(error: unknown): OpenFailure {
  const detail = errorMessage(error);
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  const known = typeof code === 'string' ? BY_CODE[code] : undefined;
  if (known) return { message: known, detail };
  if (LOCKED.test(detail)) return { message: 'The database is locked by another program. Close it there and refresh.', detail };
  if (DAMAGED.test(detail)) return { message: 'The file looks damaged, so it could not be opened as a SQLite database.', detail };
  return { message: 'The database could not be opened.', detail };
}
