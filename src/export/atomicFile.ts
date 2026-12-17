import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** On Windows a virus scanner or preview can hold a file for a moment. */
const RENAME_ATTEMPTS = 5;
const BUSY: ReadonlySet<string | undefined> = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** Leaves room for the prefix and suffix within the usual limit of 255 bytes for a name. */
const MAX_BASE_LENGTH = 60;

export interface AtomicOptions<T> {
  /**
   * Whether the result is worth keeping. When this returns false the temporary output is removed,
   * the target is left untouched and the result is still returned (for tools that report failure
   * through an exit code rather than by throwing). Defaults to keeping every result.
   */
  readonly commit?: (result: T) => boolean;
}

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

/** A name beside `path` that nobody can guess: `.<name>.<random>.<suffix>`. */
function besidePath(path: string, suffix: string): string {
  const base = [...basename(path)].slice(0, MAX_BASE_LENGTH).join('');
  return join(dirname(path), `.${base}.${randomBytes(6).toString('hex')}.${suffix}`);
}

/** Through a symbolic link, so what it points at is replaced and not the link. */
function resolved(target: string): Promise<string> {
  return realpath(target).catch(() => target);
}

/**
 * Lets `write` fill a temporary file beside `target`, then renames it into place: `target` is either
 * complete or untouched. The temporary file is created empty (exclusively, so an existing file or link
 * is never followed) before `write` runs, and removed on any failure, cancelling included.
 */
export async function writeAtomically<T>(
  target: string,
  write: (temporaryPath: string) => Promise<T>,
  options: AtomicOptions<T> = {},
): Promise<T> {
  const path = await resolved(target);
  const existing = await stat(path).catch(() => undefined);
  if (existing && !existing.isFile()) throw new Error(`${target} is not a file.`);
  const temporary = besidePath(path, 'tmp');
  await writeFile(temporary, '', { flag: 'wx' });
  try {
    const result = await write(temporary);
    if (options.commit && !options.commit(result)) {
      await rm(temporary, { force: true, maxRetries: 3 }).catch(() => undefined);
      return result;
    }
    if (existing) await chmod(temporary, existing.mode & 0o777);
    await replace(temporary, path);
    return result;
  } catch (error) {
    await rm(temporary, { force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}

async function isEmptyDirectory(path: string): Promise<boolean> {
  return (await readdir(path)).length === 0;
}

/**
 * The directory counterpart of `writeAtomically`: `write` fills a new, empty temporary directory beside
 * `target`, which is renamed into place on success and removed on failure. An existing `target` must be
 * an empty directory: a folder with anything in it is refused before `write` runs, so nothing the user
 * keeps there (an earlier dump or unrelated files) is ever deleted.
 */
export async function writeDirectoryAtomically<T>(
  target: string,
  write: (temporaryPath: string) => Promise<T>,
  options: AtomicOptions<T> = {},
): Promise<T> {
  const path = await resolved(target);
  const existing = await stat(path).catch(() => undefined);
  if (existing && !existing.isDirectory()) throw new Error(`${target} is not a folder.`);
  if (existing && !(await isEmptyDirectory(path))) throw new Error(`${target} is not empty. Choose a new or empty folder.`);
  const temporary = besidePath(path, 'tmp');
  await mkdir(temporary);
  try {
    const result = await write(temporary);
    if (options.commit && !options.commit(result)) {
      await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      return result;
    }
    // Something may have appeared in the folder while the dump ran; rmdir refuses to remove it then.
    if (await stat(path).catch(() => undefined)) await rmdir(path);
    await replace(temporary, path);
    return result;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}
