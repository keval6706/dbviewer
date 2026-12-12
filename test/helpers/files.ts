import { rmSync, symlinkSync } from 'node:fs';

/** Deletes a test folder. Windows can need a moment after a file in it was closed. */
export function removeFolder(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/** Makes a symbolic link; false where the user may not, which is usual on Windows. */
export function trySymlink(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'file');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw error;
  }
}

/** Windows forbids some characters in file names. */
export const isWindows = process.platform === 'win32';
