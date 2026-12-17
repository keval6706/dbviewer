/**
 * Runs one backup or restore: opens an SSH tunnel when the connection uses one, prepares credentials
 * (PGPASSWORD in the child environment, or a 0600 MySQL option file deleted afterwards), and runs the tool.
 * Free of VS Code APIs so integration tests can drive it.
 */
import { mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConnectionConfig, ConnectionSecrets } from '../../connections/model';
import { writeAtomically, writeDirectoryAtomically } from '../../export/atomicFile';
import type { BackupRequest, RestoreRequest } from '../../shared/backupProtocol';
import { openSshTunnel, type HostKeyVerifier } from '../../ssh/tunnel';
import { errorMessage } from '../../util/errors';
import * as a from './args';
import { runTool, type ToolExit } from './process';
import { backupSqliteFile, restoreSqliteFile } from './sqliteFiles';

export interface ToolPaths {
  readonly pgDump: string;
  readonly pgRestore: string;
  readonly psql: string;
  readonly mysqldump: string;
  readonly mysql: string;
}

export interface JobDeps {
  readonly tools: ToolPaths;
  readonly secrets: ConnectionSecrets;
  readonly verifyHost: HostKeyVerifier;
  readonly onStart: (commandLine: string) => void;
  readonly onLines: (lines: readonly string[]) => void;
  readonly signal: AbortSignal;
  readonly openTunnel?: typeof openSshTunnel;
}

export interface JobResult {
  readonly ok: boolean;
  readonly cancelled: boolean;
  readonly exitCode: number | null;
  readonly message: string;
  readonly path: string;
}

interface Invocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly stdinFile?: string;
}

/** Runs `fn` against the database's address, through a temporary SSH tunnel when configured. */
async function withEndpoint<T>(config: ConnectionConfig, deps: JobDeps, fn: (endpoint: a.Endpoint) => Promise<T>): Promise<T> {
  if (!config.ssh) {
    return fn({ host: config.host, port: config.port, user: config.user });
  }
  const tunnel = await (deps.openTunnel ?? openSshTunnel)(
    config.ssh,
    deps.secrets.sshSecret,
    { host: config.host, port: config.port },
    deps.verifyHost,
  );
  try {
    return await fn({ host: tunnel.local.host, port: tunnel.local.port, user: config.user });
  } catch (error) {
    throw tunnel.refusal() ?? error;
  } finally {
    await tunnel.close();
  }
}

/** A private directory holding the MySQL option file, removed when `fn` finishes however it ends. */
async function withMysqlDefaults<T>(config: ConnectionConfig, deps: JobDeps, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'data-studio-'));
  const file = join(dir, 'client.cnf');
  try {
    await writeFile(file, a.mysqlDefaultsFile(deps.secrets.password, config.ssl, config.sslVerify), { mode: 0o600 });
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function execute(invocation: Invocation, deps: JobDeps): Promise<ToolExit> {
  deps.onStart(a.displayCommand(invocation.command, invocation.args));
  return runTool({ ...invocation, onLines: deps.onLines, signal: deps.signal });
}

function outcome(exit: ToolExit, path: string, success: string): JobResult {
  if (exit.cancelled) return { ok: false, cancelled: true, exitCode: exit.exitCode, message: 'Cancelled.', path };
  if (exit.exitCode === 0) return { ok: true, cancelled: false, exitCode: 0, message: success, path };
  return { ok: false, cancelled: false, exitCode: exit.exitCode, message: `Failed with exit code ${exit.exitCode}; see the output above.`, path };
}

function pgEnv(config: ConnectionConfig, deps: JobDeps): Record<string, string> {
  return a.pgEnvironment(deps.secrets.password, config.ssl, config.sslVerify);
}

async function backupServer(config: ConnectionConfig, request: BackupRequest, outputPath: string, deps: JobDeps): Promise<ToolExit> {
  const options = request.options;
  return withEndpoint(config, deps, async (endpoint) => {
    if (options.kind === 'postgres') {
      const args = a.pgDumpArgs(endpoint, request.database, options, outputPath);
      return execute({ command: deps.tools.pgDump, args, env: pgEnv(config, deps) }, deps);
    }
    if (options.kind !== 'mysql') throw new Error('Unsupported backup type.');
    return withMysqlDefaults(config, deps, (file) =>
      execute({ command: deps.tools.mysqldump, args: a.mysqldumpArgs(file, endpoint, request.database, options, outputPath) }, deps),
    );
  });
}

/**
 * Dumps into a temporary file (or folder, for pg_dump's directory format) beside the chosen path and
 * moves it into place only when the tool succeeds. A failed or cancelled backup leaves an existing
 * backup at that path as it was, and never leaves a partial one behind.
 */
function dumpAtomically(config: ConnectionConfig, request: BackupRequest, deps: JobDeps): Promise<ToolExit> {
  const isDirectory = request.options.kind === 'postgres' && request.options.format === 'directory';
  const write = isDirectory ? writeDirectoryAtomically : writeAtomically;
  return write(request.outputPath, (temporary) => backupServer(config, request, temporary, deps), {
    commit: (exit) => !exit.cancelled && exit.exitCode === 0,
  });
}

async function backupJob(config: ConnectionConfig, request: BackupRequest, deps: JobDeps): Promise<JobResult> {
  if (config.dialect === 'duckdb') throw new Error('Backing up DuckDB is not supported.');
  a.safePath('Output', request.outputPath);
  if (config.dialect === 'sqlite') {
    deps.onStart(`copy ${config.filePath} → ${request.outputPath}`);
    await backupSqliteFile(config.filePath, request.outputPath);
    const size = (await stat(request.outputPath)).size;
    return { ok: true, cancelled: false, exitCode: 0, message: `Copied ${size.toLocaleString()} bytes.`, path: request.outputPath };
  }
  const exit = await dumpAtomically(config, request, deps);
  return outcome(exit, request.outputPath, 'Backup finished.');
}

async function readHeader(path: string): Promise<{ header: Buffer; isDirectory: boolean }> {
  const info = await stat(path).catch(() => undefined);
  if (!info) throw new Error(`${path} does not exist.`);
  if (info.isDirectory()) return { header: Buffer.alloc(0), isDirectory: true };
  const handle = await open(path, 'r');
  try {
    const header = Buffer.alloc(512);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return { header: header.subarray(0, bytesRead), isDirectory: false };
  } finally {
    await handle.close();
  }
}

/** Archives (custom, tar, directory) go through pg_restore; plain SQL through psql. */
export async function pgRestoreTool(request: RestoreRequest): Promise<'pg_restore' | 'psql'> {
  const { header, isDirectory } = await readHeader(request.inputPath);
  const format = request.options.pgFormat === 'auto' ? a.detectPgDumpFormat(header, isDirectory) : request.options.pgFormat;
  if (isDirectory && format === 'plain') throw new Error('A directory can only be restored as an archive.');
  return format === 'archive' ? 'pg_restore' : 'psql';
}

async function restoreServer(config: ConnectionConfig, request: RestoreRequest, deps: JobDeps): Promise<ToolExit> {
  if (config.dialect === 'postgres') {
    const tool = await pgRestoreTool(request);
    return withEndpoint(config, deps, (endpoint) => {
      const args =
        tool === 'pg_restore'
          ? a.pgRestoreArgs(endpoint, request.database, request.options, request.inputPath)
          : a.psqlRestoreArgs(endpoint, request.database, request.options, request.inputPath);
      const command = tool === 'pg_restore' ? deps.tools.pgRestore : deps.tools.psql;
      return execute({ command, args, env: pgEnv(config, deps) }, deps);
    });
  }
  if ((await readHeader(request.inputPath)).isDirectory) throw new Error('Choose a .sql file, not a folder.');
  return withEndpoint(config, deps, (endpoint) =>
    withMysqlDefaults(config, deps, (file) =>
      execute(
        { command: deps.tools.mysql, args: a.mysqlRestoreArgs(file, endpoint, request.database), stdinFile: request.inputPath },
        deps,
      ),
    ),
  );
}

async function restoreJob(config: ConnectionConfig, request: RestoreRequest, deps: JobDeps): Promise<JobResult> {
  if (config.dialect === 'duckdb') throw new Error('Restoring into DuckDB is not supported.');
  a.safePath('Input', request.inputPath);
  if (config.dialect === 'sqlite') {
    deps.onStart(`copy ${request.inputPath} → ${config.filePath}`);
    const kept = await restoreSqliteFile(request.inputPath, config.filePath);
    const note = kept ? ` The previous file was kept as ${kept}.` : '';
    return { ok: true, cancelled: false, exitCode: 0, message: `Database file replaced.${note}`, path: config.filePath };
  }
  const exit = await restoreServer(config, request, deps);
  return outcome(exit, request.inputPath, 'Restore finished.');
}

/** Turns any failure before or around the tool into a result the panel can show. */
async function safely(job: () => Promise<JobResult>, path: string): Promise<JobResult> {
  try {
    return await job();
  } catch (error) {
    return { ok: false, cancelled: false, exitCode: null, message: errorMessage(error), path };
  }
}

/** Runs a backup; never throws, failures come back as a result with a readable message. */
export function runBackup(config: ConnectionConfig, request: BackupRequest, deps: JobDeps): Promise<JobResult> {
  return safely(() => backupJob(config, request, deps), request.outputPath);
}

/** Runs a restore; never throws. The caller has already refused read-only connections and confirmed with the user. */
export function runRestore(config: ConnectionConfig, request: RestoreRequest, deps: JobDeps): Promise<JobResult> {
  return safely(() => restoreJob(config, request, deps), request.inputPath);
}
