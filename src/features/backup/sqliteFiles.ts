/**
 * SQLite backup and restore are file copies. Free of VS Code APIs so they can be tested directly.
 */
import { constants } from 'node:fs';
import { copyFile, open, rename, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeAtomically } from '../../export/atomicFile';
import { isSqliteHeader, SQLITE_HEADER_BYTES } from '../monitor/sqliteHeader';

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

async function assertSqliteFile(path: string): Promise<void> {
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) throw new Error(`${path} is not a file.`);
  const handle = await open(path, 'r');
  try {
    const header = Buffer.alloc(SQLITE_HEADER_BYTES);
    const { bytesRead } = await handle.read(header, 0, SQLITE_HEADER_BYTES, 0);
    if (!isSqliteHeader(header.subarray(0, bytesRead))) throw new Error(`${path} is not a SQLite database.`);
  } finally {
    await handle.close();
  }
}

/**
 * Pending changes in a -wal file belong to the main file they were written against.
 * Copying or replacing the main file alone would lose them or corrupt the result.
 */
async function assertNoWal(path: string, action: string): Promise<void> {
  if (await exists(`${path}-wal`)) {
    throw new Error(
      `${path}-wal exists: another program has this database open in WAL mode. Close it (or checkpoint the database) before you ${action}.`,
    );
  }
}

export async function backupSqliteFile(source: string, destination: string): Promise<void> {
  if (resolve(source) === resolve(destination)) throw new Error('Choose a backup file other than the database itself.');
  await assertSqliteFile(source);
  await assertNoWal(source, 'back it up');
  // Copied beside the destination first, so a failed copy keeps an earlier backup there intact.
  await writeAtomically(destination, (temporary) => copyFile(source, temporary));
}

function timestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/**
 * Replaces `target` with a copy of `source`. The current file is kept next to it first, and the new
 * file is copied beside the target and renamed over it, so a failure never leaves a half-written database.
 * Returns the path of the kept copy, or an empty string when there was no file to keep.
 */
export async function restoreSqliteFile(source: string, target: string, now = new Date()): Promise<string> {
  if (resolve(source) === resolve(target)) throw new Error('The backup file is the database itself.');
  await assertSqliteFile(source);
  await assertNoWal(target, 'restore it');
  const hadTarget = await exists(target);
  const kept = hadTarget ? `${target}.before-restore-${timestamp(now)}` : '';
  if (hadTarget) {
    await copyFile(target, kept, constants.COPYFILE_EXCL);
  }
  const temp = `${target}.data-studio-restore-tmp`;
  try {
    await copyFile(source, temp);
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return kept;
}
