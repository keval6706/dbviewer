/**
 * Parses connection URLs (postgres://, mysql://, mariadb://, sqlite:///path, duckdb:///path,
 * file:, jdbc:…) into
 * connection-form fields. Pure and dependency-free so the webview can parse a pasted URL without
 * the password ever leaving the form.
 */
import { DIALECT_NAME, isFileDialect, type FileDialect, type ServerDialect } from './dialects';
import { duckDbFileIssue } from './duckdbFiles';
import type { Dialect } from './types';

export interface ParsedConnectionUrl {
  readonly dialect: Dialect;
  readonly host: string;
  /** Empty when the URL has no port (the dialect's default applies). */
  readonly port: string;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly ssl: boolean;
  readonly sslVerify: boolean;
  /** SQLite and DuckDB only. */
  readonly filePath: string;
}

export type ConnectionUrlResult =
  | { readonly ok: true; readonly value: ParsedConnectionUrl }
  | { readonly ok: false; readonly error: string };

export interface ConnectionUrlOptions {
  /** Turns a relative file path into a full one; without it relative paths are rejected. */
  readonly resolveRelative?: (path: string) => string;
}

const URL_MAX = 4096;
const SCHEMES: Readonly<Record<string, Dialect>> = {
  postgres: 'postgres',
  postgresql: 'postgres',
  pgsql: 'postgres',
  mysql: 'mysql',
  mysql2: 'mysql',
  mysqlx: 'mysql',
  mariadb: 'mysql',
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  file: 'sqlite',
  duckdb: 'duckdb',
};
const SUPPORTED = 'Use a postgres://, mysql://, mariadb://, sqlite:///full/path or duckdb:///full/path URL.';

const fail = (error: string): ConnectionUrlResult => ({ ok: false, error });

class UrlError extends Error {}

function decode(text: string, what: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new UrlError(`The ${what} contains an invalid %-escape. Encode special characters, e.g. %40 for @.`);
  }
}

/** "postgresql+asyncpg" (SQLAlchemy) and "jdbc:postgresql" (Java) name the same database. */
function splitScheme(text: string): { scheme: string; rest: string } | null {
  const withoutJdbc = /^jdbc:/i.test(text) ? text.slice(5) : text;
  const match = /^([a-z][a-z0-9+.-]*):(.*)$/is.exec(withoutJdbc);
  if (!match) return null;
  return { scheme: match[1].toLowerCase().split('+')[0], rest: match[2] };
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

function filePathFrom(dialect: FileDialect, rest: string, options: ConnectionUrlOptions): string {
  const raw = decode(rest.split(/[?#]/)[0], 'file path');
  if (raw === '' || raw === '//' || /:memory:/i.test(raw)) {
    throw new UrlError('The URL has no database file. In-memory databases cannot be saved as connections.');
  }
  // sqlite:///abs, sqlite:////abs (SQLAlchemy), file:///abs and sqlite://localhost/abs all mean /abs;
  // sqlite:///C:/x means C:/x on Windows; file:./dev.db and sqlite://dev.db are relative.
  let path = raw.startsWith('//') ? raw.slice(2).replace(/^localhost(?=\/)/i, '') : raw;
  path = path.replace(/^\/{2,}/, '/');
  if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  if (isAbsolutePath(path)) return path;
  if (options.resolveRelative) return options.resolveRelative(path);
  throw new UrlError(`The ${DIALECT_NAME[dialect]} URL must contain a full file path, e.g. ${dialect}:///Users/me/app.${dialect === 'duckdb' ? 'duckdb' : 'db'}`);
}

interface HostPort {
  readonly host: string;
  readonly port: string;
}

function parsePort(text: string): string {
  if (text === '') return '';
  const n = Number(text);
  if (!/^\d+$/.test(text) || n < 1 || n > 65535) {
    throw new UrlError(`"${text}" is not a valid port. Ports are whole numbers from 1 to 65535.`);
  }
  return String(n);
}

function parseHostPort(text: string): HostPort {
  if (text.includes(',')) {
    throw new UrlError('URLs with several hosts are not supported. Keep only one host.');
  }
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end < 0) throw new UrlError('The IPv6 address is missing its closing "]".');
    const after = text.slice(end + 1);
    if (after !== '' && !after.startsWith(':')) throw new UrlError('Unexpected text after the IPv6 address.');
    return { host: decode(text.slice(1, end), 'host'), port: parsePort(after.slice(1)) };
  }
  const colons = text.split(':').length - 1;
  if (colons > 1) throw new UrlError('Put IPv6 addresses in brackets, e.g. postgres://user@[::1]:5432/db');
  const [host, port = ''] = text.split(':');
  return { host: decode(host, 'host'), port: parsePort(port) };
}

function parseQuery(text: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const pair of text.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = decode((eq < 0 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '), 'query');
    const value = eq < 0 ? '' : decode(pair.slice(eq + 1).replace(/\+/g, ' '), 'query');
    params.set(key.toLowerCase(), value);
  }
  return params;
}

const TRUE = /^(true|1|yes|on|required)$/i;
const FALSE = /^(false|0|no|off|disabled?)$/i;

/** libpq sslmode, MySQL ssl-mode, and the common ssl=true flag. Verification stays on unless the mode says otherwise. */
function tlsFrom(params: Map<string, string>): { ssl: boolean; sslVerify: boolean } {
  const mode = (params.get('sslmode') ?? params.get('ssl-mode') ?? params.get('ssl_mode') ?? '').toLowerCase().replace(/_/g, '-');
  if (mode) {
    if (mode === 'disable' || mode === 'disabled' || mode === 'allow' || mode === 'prefer' || mode === 'preferred') {
      return { ssl: false, sslVerify: true };
    }
    if (mode === 'require' || mode === 'required') return { ssl: true, sslVerify: false };
    if (mode.startsWith('verify')) return { ssl: true, sslVerify: true };
    throw new UrlError(`Unknown sslmode "${mode}". Use disable, require, verify-ca or verify-full.`);
  }
  const flag = params.get('ssl') ?? params.get('usessl') ?? params.get('tls') ?? '';
  if (TRUE.test(flag)) return { ssl: true, sslVerify: params.get('sslrejectunauthorized') !== 'false' };
  if (flag === '' || FALSE.test(flag)) return { ssl: false, sslVerify: true };
  throw new UrlError(`Unknown ssl value "${flag}". Use ssl=true or ssl=false.`);
}

function parseNetwork(dialect: ServerDialect, rest: string): ParsedConnectionUrl {
  if (!rest.startsWith('//')) {
    throw new UrlError('The URL must start with scheme://, e.g. postgres://user@host:5432/db');
  }
  const body = rest.slice(2).split('#')[0];
  const queryAt = body.indexOf('?');
  const head = queryAt < 0 ? body : body.slice(0, queryAt);
  const params = parseQuery(queryAt < 0 ? '' : body.slice(queryAt + 1));
  // The last "@" separates user info from the host, so an unencoded "@" in a password still works.
  const at = head.lastIndexOf('@');
  const userInfo = at < 0 ? '' : head.slice(0, at);
  const location = head.slice(at + 1);
  const slash = location.indexOf('/');
  const hostPort = parseHostPort(slash < 0 ? location : location.slice(0, slash));
  const database = decode((slash < 0 ? '' : location.slice(slash + 1)).replace(/\/+$/, ''), 'database name');
  if (database.includes('/')) throw new UrlError('The database name cannot contain "/".');
  const colon = userInfo.indexOf(':');
  const user = decode(colon < 0 ? userInfo : userInfo.slice(0, colon), 'user name');
  const password = colon < 0 ? '' : decode(userInfo.slice(colon + 1), 'password');
  return {
    dialect,
    host: hostPort.host || params.get('host') || 'localhost',
    port: hostPort.port || (params.has('port') ? parsePort(params.get('port') ?? '') : ''),
    user: user || params.get('user') || params.get('username') || '',
    password: password || params.get('password') || '',
    database: database || params.get('dbname') || params.get('database') || '',
    ...tlsFrom(params),
    filePath: '',
  };
}

/** Parses a connection URL. Errors are short, user-facing sentences. */
export function parseConnectionUrl(input: string, options: ConnectionUrlOptions = {}): ConnectionUrlResult {
  const text = input.trim();
  if (text === '') return fail('Paste a connection URL first.');
  if (text.length > URL_MAX) return fail('The URL is too long.');
  if (/\s/.test(text)) return fail('The URL contains spaces. Encode them as %20.');
  const parts = splitScheme(text);
  if (!parts) return fail(`This does not look like a connection URL. ${SUPPORTED}`);
  const dialect = SCHEMES[parts.scheme];
  if (!dialect) return fail(`"${parts.scheme}" URLs are not supported. ${SUPPORTED}`);
  try {
    if (isFileDialect(dialect)) {
      const filePath = filePathFrom(dialect, parts.rest, options);
      const issue = dialect === 'duckdb' ? duckDbFileIssue(filePath) : null;
      if (issue) return fail(`${issue}.`);
      return { ok: true, value: { dialect, host: '', port: '', user: '', password: '', database: '', ssl: false, sslVerify: true, filePath } };
    }
    return { ok: true, value: parseNetwork(dialect, parts.rest) };
  } catch (error) {
    if (error instanceof UrlError) return fail(error.message);
    throw error;
  }
}

/** A readable default name for a parsed URL, e.g. "app on db.example.com". */
export function suggestConnectionName(parsed: ParsedConnectionUrl): string {
  if (isFileDialect(parsed.dialect)) {
    return parsed.filePath.split(/[\\/]/).pop() || DIALECT_NAME[parsed.dialect];
  }
  return parsed.database ? `${parsed.database} on ${parsed.host}` : parsed.host;
}
