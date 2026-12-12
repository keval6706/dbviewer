import { folderIssue, normalizeFolder } from '../shared/connectionRules';
import { DIALECTS, isFileDialect } from '../shared/dialects';
import { duckDbFileIssue } from '../shared/duckdbFiles';
import type { Dialect } from '../shared/types';

export type SshAuth = 'password' | 'privateKey';

export interface SshConfig {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly auth: SshAuth;
  /** Used when auth is privateKey. */
  readonly privateKeyPath: string;
}

/** Saved connection settings. Passwords are never stored here; they live in SecretStorage. */
export interface ConnectionConfig {
  readonly id: string;
  readonly name: string;
  readonly dialect: Dialect;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
  readonly ssl: boolean;
  /** With SSL on, check the server certificate against trusted CAs. */
  readonly sslVerify: boolean;
  /** SQLite and DuckDB: the database file, or (DuckDB) a Parquet, CSV or JSON file. */
  readonly filePath: string;
  readonly ssh: SshConfig | null;
  /** Label shown everywhere the connection appears; production also asks before writes. */
  readonly environment: Environment;
  /** Block every statement that could change data, both here and on the server session. */
  readonly readOnly: boolean;
  /** Folder shown in the Connections tree. Absent (never empty) when the connection is ungrouped. */
  readonly folder?: string;
}

export type Environment = 'none' | 'development' | 'staging' | 'production';
export const ENVIRONMENTS: readonly Environment[] = ['none', 'development', 'staging', 'production'];

function environmentOf(record: Record<string, unknown>): Environment {
  return ENVIRONMENTS.includes(record.environment as Environment) ? (record.environment as Environment) : 'none';
}

/** Secrets kept per connection in VS Code SecretStorage. */
export interface ConnectionSecrets {
  readonly password: string;
  /** SSH password, or the passphrase of the private key. */
  readonly sshSecret: string;
}

export const DEFAULT_PORTS: Readonly<Record<Dialect, number>> = {
  postgres: 5432,
  mysql: 3306,
  sqlite: 0,
  duckdb: 0,
};

export type ValidationResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: string[] };

function str(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value.trim() : '';
}

function port(record: Record<string, unknown>, key: string, fallback: number): number {
  const value = record[key];
  if (value === undefined || value === '' || value === null) {
    return fallback;
  }
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(n) ? n : Number.NaN;
}

function validPort(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function validateSsh(raw: unknown, errors: string[]): SshConfig | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'object') {
    errors.push('SSH settings are malformed');
    return null;
  }
  const record = raw as Record<string, unknown>;
  const auth = record.auth === 'privateKey' ? 'privateKey' : 'password';
  const ssh: SshConfig = {
    host: str(record, 'host'),
    port: port(record, 'port', 22),
    user: str(record, 'user'),
    auth,
    privateKeyPath: str(record, 'privateKeyPath'),
  };
  if (!ssh.host) errors.push('SSH host is required');
  if (!validPort(ssh.port)) errors.push('SSH port must be between 1 and 65535');
  if (!ssh.user) errors.push('SSH user is required');
  if (auth === 'privateKey' && !ssh.privateKeyPath) errors.push('SSH private key file is required');
  return ssh;
}

/** Validates untrusted form or storage input into a ConnectionConfig. */
export function validateConnection(input: unknown): ValidationResult<ConnectionConfig> {
  if (typeof input !== 'object' || input === null) {
    return { ok: false, errors: ['Connection settings are missing'] };
  }
  const record = input as Record<string, unknown>;
  const errors: string[] = [];
  const dialect = record.dialect as Dialect;
  if (!DIALECTS.includes(dialect)) {
    return { ok: false, errors: ['Choose a database type'] };
  }

  const id = str(record, 'id');
  const name = str(record, 'name');
  if (!id) errors.push('Connection id is missing');
  if (!name) errors.push('Name is required');
  const folder = normalizeFolder(record.folder);
  const issue = folderIssue(folder);
  if (issue) errors.push(issue);
  // Saved connections from before folders have no key at all; keep it that way for ungrouped ones.
  const grouping = folder ? { folder } : {};

  if (isFileDialect(dialect)) {
    const filePath = str(record, 'filePath');
    if (!filePath) errors.push('Database file is required');
    const fileIssue = filePath && dialect === 'duckdb' ? duckDbFileIssue(filePath) : null;
    if (fileIssue) errors.push(fileIssue);
    const value: ConnectionConfig = {
      id, name, dialect, host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true, filePath, ssh: null,
      environment: environmentOf(record), readOnly: record.readOnly === true, ...grouping,
    };
    return errors.length ? { ok: false, errors } : { ok: true, value };
  }

  const value: ConnectionConfig = {
    id,
    name,
    dialect,
    host: str(record, 'host'),
    port: port(record, 'port', DEFAULT_PORTS[dialect]),
    user: str(record, 'user'),
    database: str(record, 'database'),
    ssl: record.ssl === true,
    // Verification is on unless explicitly turned off, including for connections saved before this setting existed.
    sslVerify: record.sslVerify !== false,
    filePath: '',
    ssh: validateSsh(record.ssh, errors),
    environment: environmentOf(record),
    readOnly: record.readOnly === true,
    ...grouping,
  };
  if (!value.host) errors.push('Host is required');
  if (!validPort(value.port)) errors.push('Port must be between 1 and 65535');
  if (!value.user) errors.push('User is required');
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function describeConnection(config: ConnectionConfig): string {
  if (isFileDialect(config.dialect)) {
    return config.filePath;
  }
  const via = config.ssh ? ` via ${config.ssh.host}` : '';
  const tls = config.ssl ? (config.sslVerify ? ' (TLS)' : ' (TLS, unverified)') : '';
  const db = config.database ? `/${config.database}` : '';
  return `${config.user}@${config.host}:${config.port}${db}${via}${tls}`;
}
