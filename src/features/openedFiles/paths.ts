/** Matching database files by their real location on disk. */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { expandHome } from '../../util/paths';

/** True on file systems that usually ignore letter case (macOS and Windows defaults). */
export function caseInsensitivePaths(platform: NodeJS.Platform): boolean {
  return platform === 'darwin' || platform === 'win32';
}

/** Compares two canonical paths the way the platform's file system usually does. */
export function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return caseInsensitivePaths(platform) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** The file's real path (symbolic links resolved); the absolute path when it cannot be resolved. */
export function canonicalPath(path: string): string {
  const absolute = resolve(expandHome(path));
  try {
    return realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}
