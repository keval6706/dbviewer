/**
 * Write-ahead log (WAL) checks for the sql.js SQLite adapter. Free of VS Code APIs so they can be tested directly.
 *
 * sql.js works on an in-memory copy of the main database file only. In WAL mode, committed changes can sit in
 * `<file>-wal` until a checkpoint copies them into the main file, so:
 * - with a non-empty -wal, the main file alone is stale: reading it would show old data;
 * - writing the main file back while a non-empty -wal is next to it loses data, because the next real SQLite
 *   opener finds the -wal and replays it over the new file, whatever journal mode the main file's header names.
 * An empty or missing -wal means the main file holds every committed change. The header's journal mode (bytes 18
 * and 19 are 2 in WAL mode) is not consulted: SQLite replays a non-empty -wal whatever the header says.
 */
import { stat } from 'node:fs/promises';

/** Size of `<file>-wal`, or 0 when there is none. */
export async function walSize(filePath: string): Promise<number> {
  const info = await stat(`${filePath}-wal`).catch(() => undefined);
  return info?.isFile() ? info.size : 0;
}

function checkpointHint(filePath: string): string {
  return (
    'Close the other program that has it open, or checkpoint it with ' +
    `sqlite3 "${filePath}" "PRAGMA wal_checkpoint(TRUNCATE);" (or run PRAGMA wal_checkpoint(TRUNCATE) in that program), then try again.`
  );
}

/** Refuses to open a file whose latest changes are still only in its -wal file. */
export async function assertNoPendingWal(filePath: string): Promise<void> {
  if ((await walSize(filePath)) > 0) {
    throw new Error(
      `${filePath} has changes that are still only in its write-ahead log (${filePath}-wal), so Data Studio would show out-of-date data. ` +
        checkpointHint(filePath),
    );
  }
}

/** Refuses to write the main file back once a non-empty -wal has appeared next to it. */
export async function assertNoWalBeforeWrite(filePath: string): Promise<void> {
  if ((await walSize(filePath)) > 0) {
    throw new Error(
      `${filePath} was changed by another program in WAL mode (${filePath}-wal is not empty), so your change was not saved; ` +
        `saving would lose that program's changes. ${checkpointHint(filePath)}`,
    );
  }
}
