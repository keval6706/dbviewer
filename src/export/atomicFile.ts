import { randomBytes } from 'node:crypto';
import { chmod, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** On Windows a virus scanner or preview can hold a file for a moment. */
const RENAME_ATTEMPTS = 5;
const BUSY: ReadonlySet<string | undefined> = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** Leaves room for the prefix and suffix within the usual limit of 255 bytes for a name. */
const MAX_BASE_LENGTH = 60;

async function replace(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt === RENAME_ATTEMPTS || !BUSY.has((error as NodeJS.ErrnoException).code)) throw error;
      await delay(50 * attempt);
    }
  }
}

/**
 * Lets `write` fill a temporary file beside `target`, then renames it into place: `target` is either
 * complete or untouched. The temporary file is removed on any failure, cancelling included.
 */
export async function writeAtomically<T>(target: string, write: (temporaryPath: string) => Promise<T>): Promise<T> {
  // Through a symbolic link, so the file it points at is replaced and not the link.
  const path = await realpath(target).catch(() => target);
  const existing = await stat(path).catch(() => undefined);
  if (existing && !existing.isFile()) throw new Error(`${target} is not a file.`);
  const base = [...basename(path)].slice(0, MAX_BASE_LENGTH).join('');
  const temporary = join(dirname(path), `.${base}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    const result = await write(temporary);
    if (existing) await chmod(temporary, existing.mode & 0o777);
    await replace(temporary, path);
    return result;
  } catch (error) {
    await rm(temporary, { force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}
