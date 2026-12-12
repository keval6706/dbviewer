import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { EngineIntegrityError } from './errors';
import { extractEngine } from './extract';
import { ENGINE_FILE, type EngineRelease } from './release';

/** Written last, inside the folder that is renamed into place: without it, a folder is not an engine. */
const RECEIPT = 'install.json';
const TEMP_PREFIX = '.tmp-';
/** Extracting takes seconds, so an older temporary folder was left by a crash. */
const STALE_TEMP_MS = 60 * 60 * 1000;
const RENAME_ATTEMPTS = 5;

interface Receipt {
  readonly integrity: string;
  readonly files: Readonly<Record<string, number>>;
}

const engineFolder = (root: string, release: EngineRelease): string => join(root, release.version, release.platform);

async function readReceipt(folder: string): Promise<Receipt | undefined> {
  try {
    const value = JSON.parse(await readFile(join(folder, RECEIPT), 'utf8')) as Partial<Receipt> | null;
    return typeof value?.integrity === 'string' && typeof value.files === 'object' && value.files !== null
      ? { integrity: value.integrity, files: value.files }
      : undefined;
  } catch {
    // Missing or unreadable: not an installed engine.
    return undefined;
  }
}

async function hasSize(path: string, size: number | undefined): Promise<boolean> {
  const stats = await lstat(path).catch(() => undefined);
  return stats !== undefined && stats.isFile() && stats.size === size;
}

/** Path of `duckdb.node` when this release is completely installed. */
export async function findEngine(root: string, release: EngineRelease): Promise<string | undefined> {
  const folder = engineFolder(root, release);
  const receipt = await readReceipt(folder);
  if (receipt?.integrity !== release.integrity) return undefined;
  const present = await Promise.all(release.requiredFiles.map((name) => hasSize(join(folder, name), receipt.files[name])));
  return present.every(Boolean) ? join(folder, ENGINE_FILE) : undefined;
}

function verify(archive: Uint8Array, release: EngineRelease): void {
  const actual = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  if (actual !== release.integrity) throw new EngineIntegrityError();
}

/**
 * Renames the finished folder into place. When another window got there first, its engine is used; a
 * half-removed engine in the way is moved aside.
 */
async function publish(staged: string, temp: string, root: string, release: EngineRelease): Promise<string> {
  const target = engineFolder(root, release);
  let failure: unknown;
  for (let attempt = 1; attempt <= RENAME_ATTEMPTS; attempt++) {
    try {
      await rename(staged, target);
      return join(target, ENGINE_FILE);
    } catch (error) {
      failure = error;
    }
    const existing = await findEngine(root, release);
    if (existing) return existing;
    // Either may fail for a moment on Windows, while a virus scanner holds the new files.
    await rename(target, join(temp, `old-${attempt}`)).catch(() => undefined);
    await delay(50 * attempt);
  }
  throw new Error('The DuckDB engine could not be put in place. Close other VS Code windows that use DuckDB and try again.', {
    cause: failure,
  });
}

/**
 * Checks the archive, extracts it next to its final place and renames it there, so there is never a
 * half-installed engine. Nothing is extracted unless the SHA-512 matches. `replace` discards an engine
 * that is already installed.
 */
export async function installEngine(
  root: string,
  release: EngineRelease,
  archive: Uint8Array,
  options: { readonly replace?: boolean } = {},
): Promise<string> {
  verify(archive, release);
  await mkdir(join(root, release.version), { recursive: true });
  const temp = await mkdtemp(join(root, TEMP_PREFIX));
  try {
    const staged = join(temp, 'engine');
    await mkdir(staged);
    const files = await extractEngine(archive, release, staged);
    const receipt: Receipt = { integrity: release.integrity, files };
    await writeFile(join(staged, RECEIPT), JSON.stringify(receipt), { flush: true });
    if (options.replace) {
      // If it is missing or in use, publishing deals with it.
      await rename(engineFolder(root, release), join(temp, 'replaced')).catch(() => undefined);
    }
    return await publish(staged, temp, root, release);
  } finally {
    await discard(temp);
  }
}

/** Deletes a folder; false when something in it is still in use (a loaded DLL on Windows). */
async function discard(path: string): Promise<boolean> {
  return rm(path, { recursive: true, force: true, maxRetries: 3 }).then(
    () => true,
    () => false,
  );
}

/** Entry names, or none when the folder does not exist. */
const names = (folder: string): Promise<readonly string[]> => readdir(folder).catch(() => []);

async function subfolders(folder: string): Promise<readonly string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name));
}

async function isStale(path: string): Promise<boolean> {
  const stats = await lstat(path).catch(() => undefined);
  return stats !== undefined && Date.now() - stats.mtimeMs > STALE_TEMP_MS;
}

/** What can go: engines of other versions, half-removed ones, and leftovers of a crash. */
async function leftovers(root: string, version: string): Promise<readonly string[]> {
  const found = await Promise.all(
    (await names(root)).map(async (name): Promise<readonly string[]> => {
      const path = join(root, name);
      if (name.startsWith(TEMP_PREFIX)) return (await isStale(path)) ? [path] : [];
      if (name !== version) return [path];
      const platforms = await subfolders(path);
      const complete = await Promise.all(platforms.map(readReceipt));
      return platforms.filter((_, index) => !complete[index]);
    }),
  );
  return found.flat();
}

/**
 * Deletes everything except the installed engines of `version`. False when something is left for later:
 * files in use, or a recent temporary folder, which may belong to another window.
 */
export async function tidyEngines(root: string, version: string): Promise<boolean> {
  const results = await Promise.all((await leftovers(root, version)).map(discard));
  return results.every(Boolean) && !(await names(root)).some((name) => name.startsWith(TEMP_PREFIX));
}

/**
 * Removes every installed engine. The receipts go first, so an engine whose files are in use no longer
 * counts as installed and can be deleted later. False when some files are still there.
 */
export async function removeEngines(root: string, version: string): Promise<boolean> {
  for (const name of await names(root)) {
    if (name.startsWith(TEMP_PREFIX)) continue;
    for (const folder of await subfolders(join(root, name))) {
      await rm(join(folder, RECEIPT), { force: true });
    }
  }
  return tidyEngines(root, version);
}

/** Bytes used by the engines on disk. */
export async function diskUsage(folder: string): Promise<number> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(
    entries.filter((entry) => entry.isFile()).map(async (entry) => (await lstat(join(entry.parentPath, entry.name))).size),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}
