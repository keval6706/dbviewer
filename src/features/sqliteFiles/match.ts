/** Matching and creating connections for SQLite files; no VS Code APIs, so it is unit-tested directly. */
import { randomUUID } from 'node:crypto';
import type { ConnectionConfig } from '../../connections/model';
import { uniqueFileConnectionName } from './naming';
import { canonicalPath, samePath } from './paths';

/** Folder that connections created for opened files go into. */
export const OPENED_FILES_FOLDER = 'Opened files';

/** The first SQLite connection whose file is the same file on disk as `realPath`. */
export function findFileConnection(
  configs: readonly ConnectionConfig[],
  realPath: string,
  platform: NodeJS.Platform = process.platform,
): ConnectionConfig | undefined {
  return configs.find((c) => c.dialect === 'sqlite' && c.filePath && samePath(canonicalPath(c.filePath), realPath, platform));
}

/** A new SQLite connection for the file, named after it, in the "Opened files" folder. */
export function newFileConnection(realPath: string, existingNames: readonly string[]): ConnectionConfig {
  return {
    id: randomUUID(),
    name: uniqueFileConnectionName(realPath, existingNames),
    dialect: 'sqlite',
    host: '',
    port: 0,
    user: '',
    database: '',
    ssl: false,
    sslVerify: true,
    filePath: realPath,
    ssh: null,
    environment: 'none',
    readOnly: false,
    folder: OPENED_FILES_FOLDER,
  };
}

