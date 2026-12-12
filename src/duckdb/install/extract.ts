import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import type { EngineRelease } from './release';
import { tarEntries } from './tar';

/** Room for tar headers and padding on top of the files themselves. */
const TAR_OVERHEAD = 64 * 1024;

async function* unzipped(archive: Uint8Array): AsyncGenerator<Buffer> {
  const gunzip = createGunzip();
  gunzip.end(archive);
  try {
    for await (const chunk of gunzip) yield chunk as Buffer;
  } catch (error) {
    throw new Error('The DuckDB archive is damaged.', { cause: error });
  } finally {
    gunzip.destroy();
  }
}

/** Writes a new file and waits until it is on disk; never follows or replaces something already there. */
async function writeNew(path: string, content: AsyncIterable<Buffer>): Promise<void> {
  const file = await open(path, 'wx', 0o644);
  try {
    await file.writeFile(content);
    await file.sync();
  } finally {
    await file.close();
  }
}

/**
 * Extracts the engine's files into an empty folder and returns their sizes. Only regular files with the
 * exact names in `release` are written, under those names; every other entry is ignored.
 */
export async function extractEngine(
  archive: Uint8Array,
  release: EngineRelease,
  folder: string,
): Promise<Readonly<Record<string, number>>> {
  const wanted = new Map([...release.requiredFiles, ...release.optionalFiles].map((name) => [`package/${name}`, name]));
  const sizes = new Map<string, number>();
  for await (const entry of tarEntries(unzipped(archive), release.unpackedSize + TAR_OVERHEAD)) {
    const name = entry.isFile ? wanted.get(entry.name) : undefined;
    if (name === undefined) continue;
    if (sizes.has(name)) throw new Error(`The DuckDB archive contains ${name} twice.`);
    await writeNew(join(folder, name), entry.content);
    sizes.set(name, entry.size);
  }
  const missing = release.requiredFiles.find((name) => !sizes.has(name));
  if (missing) throw new Error(`The DuckDB archive does not contain ${missing}.`);
  return Object.fromEntries(sizes);
}
