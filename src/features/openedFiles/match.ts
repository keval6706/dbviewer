/** Matching and creating connections for opened files; no VS Code APIs, so it is unit-tested directly. */
import { randomUUID } from 'node:crypto';
import type { ConnectionConfig } from '../../connections/model';
import type { FileDialect } from '../../shared/dialects';
import { uniqueFileConnectionName } from './naming';
import { canonicalPath, samePath } from './paths';

/** Folder that connections created for opened files go into. */
export const OPENED_FILES_FOLDER = 'Opened files';

/** The first connection of that type whose file is the same file on disk as `realPath`. */
export function findFileConnection(
  configs: readonly ConnectionConfig[],
  dialect: FileDialect,
  realPath: string,
  platform: NodeJS.Platform = process.platform,
): ConnectionConfig | undefined {
  return configs.find((c) => c.dialect === dialect && c.filePath && samePath(canonicalPath(c.filePath), realPath, platform));
}

/** A new connection for the file, named after it, in the "Opened files" folder. */
export function newFileConnection(dialect: FileDialect, realPath: string, existingNames: readonly string[], readOnly = false): ConnectionConfig {
  return {
    id: randomUUID(),
    name: uniqueFileConnectionName(realPath, existingNames),
    dialect,
    host: '',
    port: 0,
    user: '',
    database: '',
    ssl: false,
    sslVerify: true,
    filePath: realPath,
    ssh: null,
    environment: 'none',
    readOnly,
    folder: OPENED_FILES_FOLDER,
  };
}
