/**
 * Opens DuckDB files and shares them. Two instances of one file in the same process are not
 * protected by the file lock (locks are per process) and lose each other's changes, so every
 * adapter of a file uses one instance, closed when the last of them closes.
 */
import type { DuckDBConnection, DuckDBInstance } from '@duckdb/node-api';
import { open, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { getDuckDB, type DuckDBModule } from '../../duckdb/engine';
import { dataFileFormat } from '../../shared/duckdbFiles';
import { createViewSql, duckDbLiteral, viewNameFor } from './dataFile';
import { openError } from './errors';
import { attachedPaths, fileKey, fileKeyIfExists } from './fileKeys';

interface SharedInstance {
  readonly key: string;
  readonly readOnly: boolean;
  readonly opened: Promise<DuckDBInstance>;
  users: number;
}

/** One connection to a shared instance. */
export interface DuckDbLease {
  readonly connection: DuckDBConnection;
  /** Call before running ATTACH; throws when the file is open through another instance. */
  checkAttach(sql: string): Promise<void>;
  /** Closes the connection, and the file when nobody else uses it. */
  release(): void;
  /** Opens the file anew for the next user, after a fatal error made this instance unusable. */
  discard(): void;
}

const shared = new Map<string, SharedInstance>();
let nextTempDirectory = 0;
let extensionDirectory = join(tmpdir(), 'data-studio-duckdb-extensions');

/** Where DuckDB puts extensions the user installs with INSTALL, instead of its default in the home folder. Set at activation. */
export function setExtensionDirectory(path: string): void {
  extensionDirectory = path;
}

const SQLITE_MAGIC = 'SQLite format 3\0';

/** Checks the path up front, for clearer messages than DuckDB's own. */
async function checkFile(filePath: string): Promise<void> {
  const info = await stat(filePath).catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === 'ENOENT' ? `File not found: ${filePath}` : `Could not read ${filePath}: ${error.message}`);
  });
  if (!info.isFile()) {
    throw new Error(`Not a file: ${filePath}`);
  }
}

/**
 * Explains a SQLite file chosen by mistake. Not for a file that is open here: on Windows nobody else,
 * not even this process, can read a database that DuckDB has open for writing.
 */
async function checkHeader(filePath: string): Promise<void> {
  const handle = await open(filePath, 'r').catch((error: NodeJS.ErrnoException) => {
    // Open in another program; DuckDB's own error names it.
    if (error.code === 'EBUSY') return undefined;
    throw new Error(`Could not read ${filePath}: ${error.message}`);
  });
  if (!handle) return;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SQLITE_MAGIC.length), 0, SQLITE_MAGIC.length, 0);
    if (buffer.subarray(0, bytesRead).toString('latin1') === SQLITE_MAGIC) {
      throw new Error(`${filePath} is a SQLite database. Choose SQLite as the database type.`);
    }
  } finally {
    await handle.close();
  }
}

/** Files that were added to an instance with ATTACH (its own file included). */
async function attachedKeys(entry: SharedInstance): Promise<readonly (string | undefined)[]> {
  const connection = await (await entry.opened).connect();
  try {
    const result = await connection.run('SELECT path FROM duckdb_databases() WHERE path IS NOT NULL');
    return await Promise.all((await result.getRows()).map(([path]) => fileKeyIfExists(String(path))));
  } finally {
    connection.closeSync();
  }
}

async function isAttached(key: string, except?: SharedInstance): Promise<boolean> {
  const others = [...shared.values()].filter((entry) => entry !== except);
  // An instance that failed to open, or is being closed, has nothing attached.
  const keys = await Promise.all(others.map((entry) => attachedKeys(entry).catch(() => [])));
  return keys.flat().includes(key);
}

/** Refuses ATTACH of a file another connection in this window has open: the two would overwrite each other's changes. */
async function assertCanAttach(entry: SharedInstance, filePath: string, sql: string): Promise<void> {
  for (const path of attachedPaths(sql, dirname(filePath))) {
    const key = await fileKeyIfExists(path);
    if (key !== undefined && (await isAttached(key, entry))) {
      throw new Error(`${path} is already open in this window through another connection. Disconnect that one first; DuckDB must not open a file twice.`);
    }
  }
}

function configFor(readOnly: boolean): Record<string, string> {
  nextTempDirectory += 1;
  return {
    // Nothing is downloaded or loaded unless the user runs INSTALL and LOAD.
    autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false',
    extension_directory: extensionDirectory,
    errors_as_json: 'true',
    // Spill files of big sorts; DuckDB creates the folder when needed and removes it afterwards.
    temp_directory: join(tmpdir(), `data-studio-duckdb-${process.pid}-${nextTempDirectory}`),
    ...(readOnly ? { access_mode: 'READ_ONLY' } : {}),
  };
}

async function openDatabaseFile(duckdb: DuckDBModule, filePath: string, readOnly: boolean): Promise<DuckDBInstance> {
  try {
    return await duckdb.DuckDBInstance.create(filePath, configFor(readOnly));
  } catch (error) {
    throw openError(error, filePath);
  }
}

/** An in-memory database whose only object is a view over the data file. */
async function openDataFile(duckdb: DuckDBModule, filePath: string): Promise<DuckDBInstance> {
  const format = dataFileFormat(filePath);
  if (!format) throw new Error(`Not a data file: ${filePath}`);
  const instance = await duckdb.DuckDBInstance.create(':memory:', configFor(false));
  try {
    const connection = await instance.connect();
    try {
      await connection.run(createViewSql(viewNameFor(filePath), filePath, format));
    } finally {
      connection.closeSync();
    }
    return instance;
  } catch (error) {
    instance.closeSync();
    throw openError(error, filePath);
  }
}

function forget(entry: SharedInstance): void {
  if (shared.get(entry.key) === entry) shared.delete(entry.key);
}

function drop(entry: SharedInstance, instance: DuckDBInstance | undefined): void {
  entry.users -= 1;
  if (entry.users === 0) {
    forget(entry);
    instance?.closeSync();
  }
}

function joinOrOpen(key: string, readOnly: boolean, filePath: string, create: () => Promise<DuckDBInstance>): SharedInstance {
  const existing = shared.get(key);
  if (existing) {
    if (existing.readOnly !== readOnly) {
      throw new Error(
        `${filePath} is already open ${existing.readOnly ? 'read-only' : 'for writing'} through another connection in this window. ` +
          'Disconnect that one first, or use the same Read-only setting for both.',
      );
    }
    existing.users += 1;
    return existing;
  }
  const entry: SharedInstance = { key, readOnly, opened: create(), users: 1 };
  shared.set(key, entry);
  return entry;
}

/** Opens `filePath` (a database or a data file), or joins the instance that already has it open. */
export async function openDuckDb(filePath: string, readOnly: boolean): Promise<DuckDbLease> {
  const isDataFile = dataFileFormat(filePath) !== undefined;
  await checkFile(filePath);
  const duckdb = await getDuckDB();
  // A data file is not locked and may be replaced while open, so its path identifies it.
  const key = isDataFile ? `data:${readOnly}:${await realpath(filePath)}` : await fileKey(filePath);
  if (!isDataFile && !shared.has(key)) {
    if (await isAttached(key)) {
      throw new Error(`${filePath} is attached to another DuckDB connection in this window. Run DETACH there, or disconnect it, first.`);
    }
    await checkHeader(filePath);
  }
  const entry = joinOrOpen(key, readOnly, filePath, () => (isDataFile ? openDataFile(duckdb, filePath) : openDatabaseFile(duckdb, filePath, readOnly)));
  let instance: DuckDBInstance | undefined;
  try {
    instance = await entry.opened;
    const connection = await instance.connect();
    // Relative names in SQL ('other.parquet') are looked up next to the opened file.
    await connection.run(`SET file_search_path = ${duckDbLiteral(dirname(filePath))}`);
    return lease(entry, instance, connection, filePath);
  } catch (error) {
    drop(entry, instance);
    throw error;
  }
}

function lease(entry: SharedInstance, instance: DuckDBInstance, connection: DuckDBConnection, filePath: string): DuckDbLease {
  let released = false;
  return {
    connection,
    checkAttach: (sql) => assertCanAttach(entry, filePath, sql),
    release: () => {
      if (released) return;
      released = true;
      connection.closeSync();
      drop(entry, instance);
    },
    discard: () => forget(entry),
  };
}

/** Files open right now. For tests. */
export function openInstanceCount(): number {
  return shared.size;
}

/** Creates a new, empty database. Fails when the file exists. */
export async function createDuckDbFile(filePath: string): Promise<void> {
  if (await stat(filePath).catch(() => undefined)) {
    throw new Error(`${filePath} already exists`);
  }
  const duckdb = await getDuckDB();
  const instance = await openDatabaseFile(duckdb, filePath, false);
  instance.closeSync();
}
