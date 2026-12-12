/** Identifies database files, so one file is never opened twice in this process. */
import { realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

/** The same file reached through links gets the same key. Throws when the file does not exist. */
export async function fileKey(filePath: string): Promise<string> {
  const { dev, ino } = await stat(filePath, { bigint: true });
  return ino === 0n ? `path:${await realpath(filePath)}` : `file:${dev}:${ino}`;
}

/** The key, or undefined for a missing file and things that are not files (`:memory:`, URLs). */
export async function fileKeyIfExists(filePath: string): Promise<string | undefined> {
  return fileKey(filePath).catch(() => undefined);
}

const ATTACH_PATH = /\battach\s+(?:or\s+replace\s+)?(?:database\s+)?(?:if\s+not\s+exists\s+)?'((?:[^']|'')*)'/gi;

/** Paths named by ATTACH statements in `sql`; relative ones as DuckDB may resolve them. Pure, unit-tested. */
export function attachedPaths(sql: string, folder: string): string[] {
  return [...sql.matchAll(ATTACH_PATH)].flatMap((match) => {
    const path = match[1].replaceAll("''", "'");
    return [...new Set([resolve(path), resolve(folder, path)])];
  });
}
