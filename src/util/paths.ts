import { homedir } from 'node:os';

/** Expands a leading "~/" (or "~\" on Windows) to the user's home folder. */
export function expandHome(path: string): string {
  return /^~[\\/]/.test(path) ? `${homedir()}${path.slice(1)}` : path;
}
