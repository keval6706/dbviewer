/** Finds or creates the connection used for a file opened from the Explorer. */
import * as vscode from 'vscode';
import type { ConnectionConfig } from '../../connections/model';
import type { ConnectionStore } from '../../connections/store';
import type { FileDialect } from '../../shared/dialects';
import { findFileConnection, newFileConnection } from './match';
import { canonicalPath } from './paths';

/**
 * Setting dataStudio.sqlite.saveOpenedFiles: keep created connections after the window closes. It
 * applies to every opened file; the name is from when only SQLite files could be opened.
 */
export function saveOpenedFiles(): boolean {
  return vscode.workspace.getConfiguration('dataStudio.sqlite').get<boolean>('saveOpenedFiles', true);
}

/** Pending creations by real path, so opening the same file twice at once creates one connection. */
const creating = new Map<string, Promise<ConnectionResult>>();

export interface ConnectionResult {
  readonly config: ConnectionConfig;
  /** True when this call created the connection. */
  readonly created: boolean;
}

export interface FileToConnect {
  readonly dialect: FileDialect;
  readonly path: string;
  /** For a new connection, when the file cannot be written anyway. */
  readonly readOnly?: boolean;
}

/**
 * Reuses the connection for the file if there is one; otherwise creates one, saved or kept for this
 * window only depending on dataStudio.sqlite.saveOpenedFiles.
 */
export function connectionForFile(store: ConnectionStore, file: FileToConnect): Promise<ConnectionResult> {
  const { dialect } = file;
  const realPath = canonicalPath(file.path);
  const existing = findFileConnection(store.list(), dialect, realPath);
  if (existing) return Promise.resolve({ config: existing, created: false });
  const key = `${dialect}:${realPath.toLowerCase()}`;
  const pending = creating.get(key);
  if (pending) return pending;
  const attempt = (async (): Promise<ConnectionResult> => {
    const config = newFileConnection(dialect, realPath, store.list().map((c) => c.name), file.readOnly);
    if (saveOpenedFiles()) {
      await store.save(config, { password: '', sshSecret: '' });
    } else {
      store.addUnsaved(config);
    }
    return { config, created: true };
  })().finally(() => creating.delete(key));
  creating.set(key, attempt);
  return attempt;
}
