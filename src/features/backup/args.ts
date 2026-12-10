/**
 * Builds argument arrays for pg_dump, pg_restore, psql, mysqldump and mysql.
 * Processes are spawned without a shell, so every value is its own argv element. Options use the
 * `--name=value` form, which a tool cannot mistake for another flag; values that would still be read
 * as flags (positional names starting with "-") are rejected outright. Passwords never appear here.
 */
import { isAbsolute } from 'node:path';
import type { MysqlBackupOptions, PgBackupOptions, RestoreOptions } from '../../shared/backupProtocol';

export interface Endpoint {
  readonly host: string;
  readonly port: number;
  readonly user: string;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Rejects empty values, control characters and anything a tool could parse as an option. */
export function safeValue(label: string, value: string): string {
  if (value.length === 0) throw new Error(`${label} must not be empty.`);
  if (CONTROL_CHARS.test(value)) throw new Error(`${label} must not contain control characters.`);
  if (value.startsWith('-')) throw new Error(`${label} must not start with "-": ${value}`);
  return value;
}

/**
 * libpq treats a database name containing "=" or starting with a URI prefix as a whole connection
 * string, which could silently change the host or TLS settings, so such names are refused.
 */
export function safePgDatabase(name: string): string {
  safeValue('Database name', name);
  if (name.includes('=') || /^postgres(ql)?:\/\//i.test(name)) {
    throw new Error(`Database names containing "=" or starting with postgres:// cannot be used with the PostgreSQL tools: ${name}`);
  }
  return name;
}

export function safePath(label: string, path: string): string {
  if (!path || CONTROL_CHARS.test(path)) throw new Error(`${label} is not a valid path.`);
  if (!isAbsolute(path)) throw new Error(`${label} must be a full path: ${path}`);
  if (path.startsWith('-')) throw new Error(`${label} must not start with "-".`);
  return path;
}

function safePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port: ${port}`);
  return port;
}

function pgConnectionArgs(endpoint: Endpoint, database: string): string[] {
  return [
    `--host=${safeValue('Host', endpoint.host)}`,
    `--port=${safePort(endpoint.port)}`,
    `--username=${safeValue('User', endpoint.user)}`,
    `--dbname=${safePgDatabase(database)}`,
    // Never prompt: the password comes from PGPASSWORD, and a prompt would hang the hidden process.
    '--no-password',
  ];
}

function repeated(flag: string, label: string, values: readonly string[]): string[] {
  return values.map((value) => `${flag}=${safeValue(label, value)}`);
}

export function pgDumpArgs(endpoint: Endpoint, database: string, options: PgBackupOptions, outputPath: string): string[] {
  const plain = options.format === 'plain';
  return [
    ...pgConnectionArgs(endpoint, database),
    `--format=${options.format}`,
    `--file=${safePath('Output', outputPath)}`,
    '--verbose',
    ...(options.content === 'schema' ? ['--schema-only'] : options.content === 'data' ? ['--data-only'] : []),
    ...repeated('--schema', 'Schema', options.includeSchemas),
    ...repeated('--exclude-schema', 'Excluded schema', options.excludeSchemas),
    ...repeated('--table', 'Table', options.includeTables),
    ...repeated('--exclude-table', 'Excluded table', options.excludeTables),
    ...(options.noOwner ? ['--no-owner'] : []),
    // Archive formats decide about DROP statements at restore time instead.
    ...(plain && options.clean ? ['--clean'] : []),
    ...(plain && options.clean && options.ifExists ? ['--if-exists'] : []),
  ];
}

export function pgRestoreArgs(endpoint: Endpoint, database: string, options: RestoreOptions, inputPath: string): string[] {
  return [
    ...pgConnectionArgs(endpoint, database),
    '--verbose',
    '--exit-on-error',
    ...(options.clean ? ['--clean'] : []),
    ...(options.clean && options.ifExists ? ['--if-exists'] : []),
    ...(options.noOwner ? ['--no-owner'] : []),
    ...(options.singleTransaction ? ['--single-transaction'] : []),
    safePath('Input', inputPath),
  ];
}

export function psqlRestoreArgs(endpoint: Endpoint, database: string, options: RestoreOptions, inputPath: string): string[] {
  return [
    ...pgConnectionArgs(endpoint, database),
    // Ignore ~/.psqlrc so personal settings cannot change what the restore does.
    '--no-psqlrc',
    '--quiet',
    '--set=ON_ERROR_STOP=1',
    ...(options.singleTransaction ? ['--single-transaction'] : []),
    `--file=${safePath('Input', inputPath)}`,
  ];
}

function mysqlConnectionArgs(defaultsFile: string, endpoint: Endpoint): string[] {
  return [
    // Must be the first argument; it holds the password so it never shows in a process list.
    `--defaults-extra-file=${safePath('Defaults file', defaultsFile)}`,
    `--host=${safeValue('Host', endpoint.host)}`,
    `--port=${safePort(endpoint.port)}`,
    `--user=${safeValue('User', endpoint.user)}`,
    // Without this, "localhost" means the Unix socket and the port is ignored.
    '--protocol=TCP',
  ];
}

export function mysqldumpArgs(
  defaultsFile: string,
  endpoint: Endpoint,
  database: string,
  options: MysqlBackupOptions,
  outputPath: string,
): string[] {
  return [
    ...mysqlConnectionArgs(defaultsFile, endpoint),
    `--result-file=${safePath('Output', outputPath)}`,
    '--verbose',
    // Tablespace statements need the PROCESS privilege and only matter for NDB Cluster.
    '--no-tablespaces',
    ...(options.singleTransaction ? ['--single-transaction'] : []),
    ...(options.routines ? ['--routines'] : []),
    options.triggers ? '--triggers' : '--skip-triggers',
    ...(options.events ? ['--events'] : []),
    ...(options.noData ? ['--no-data'] : []),
    safeValue('Database name', database),
    ...options.tables.map((table) => safeValue('Table', table)),
  ];
}

/** The dump is fed on stdin, so no file name reaches the client's argument list. */
export function mysqlRestoreArgs(defaultsFile: string, endpoint: Endpoint, database: string): string[] {
  return [...mysqlConnectionArgs(defaultsFile, endpoint), `--database=${safeValue('Database name', database)}`, '--show-warnings'];
}

/** Quotes a value for MySQL option files: backslash and double quote are escaped inside double quotes. */
export function optionFileValue(value: string): string {
  if (/[\r\n\u0000]/.test(value)) {
    throw new Error('The password contains a line break, which MySQL option files cannot hold.');
  }
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/**
 * Contents of the temporary --defaults-extra-file. TLS options use the "loose-" prefix so a client
 * that does not know one (MariaDB vs MySQL spell them differently) ignores it instead of failing.
 */
export function mysqlDefaultsFile(password: string, ssl: boolean, sslVerify: boolean): string {
  const lines = ['[client]', `password=${optionFileValue(password)}`];
  if (ssl) {
    lines.push(`loose-ssl-mode=${sslVerify ? 'VERIFY_IDENTITY' : 'REQUIRED'}`, 'loose-ssl=1');
    lines.push(`loose-ssl-verify-server-cert=${sslVerify ? 1 : 0}`);
  }
  return `${lines.join('\n')}\n`;
}

/** libpq environment for the child: password and TLS mode never go on the command line. */
export function pgEnvironment(password: string, ssl: boolean, sslVerify: boolean): Record<string, string> {
  return {
    PGPASSWORD: password,
    PGSSLMODE: ssl ? (sslVerify ? 'verify-full' : 'require') : 'disable',
    PGCONNECT_TIMEOUT: '15',
    PGAPPNAME: 'Data Studio backup',
  };
}

/** A copy-pasteable rendering of the command for the log; it never contains secrets. */
export function displayCommand(command: string, args: readonly string[]): string {
  const quote = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
  return [command, ...args].map(quote).join(' ');
}

/** pg_dump custom archives start with "PGDMP"; tar archives have "ustar" at byte 257. */
export function detectPgDumpFormat(header: Uint8Array, isDirectory: boolean): 'plain' | 'archive' {
  if (isDirectory) return 'archive';
  const text = (start: number, length: number) => String.fromCharCode(...header.subarray(start, start + length));
  if (header.length >= 5 && text(0, 5) === 'PGDMP') return 'archive';
  if (header.length >= 262 && text(257, 5) === 'ustar') return 'archive';
  return 'plain';
}
