/** What workspace discovery finds: a connection suggestion with where it came from. */
import type { ParsedConnectionUrl } from '../../../shared/connectionUrl';
import { DIALECT_NAME, isFileDialect } from '../../../shared/dialects';
import type { Environment } from '../../../connections/model';
import type { Dialect } from '../../../shared/types';

export interface DiscoveredConnection {
  /** Suggested connection name. */
  readonly name: string;
  /** Workspace-relative file it was found in (set by the scanner). */
  readonly source: string;
  /** Where in the file, e.g. "DATABASE_URL" or "service db". Never a value. */
  readonly origin: string;
  readonly dialect: Dialect;
  readonly host: string;
  /** 0 for SQLite and DuckDB. */
  readonly port: number;
  readonly user: string;
  /** Stored as a secret on creation; never shown or logged. */
  readonly password: string;
  readonly database: string;
  readonly ssl: boolean;
  readonly sslVerify: boolean;
  readonly filePath: string;
}

export const DEFAULT_PORT: Readonly<Record<Dialect, number>> = { postgres: 5432, mysql: 3306, sqlite: 0, duckdb: 0 };

/** Builds a candidate from a parsed URL, filling the dialect's default port. */
export function fromParsedUrl(parsed: ParsedConnectionUrl, name: string, origin: string): DiscoveredConnection {
  return {
    name,
    source: '',
    origin,
    dialect: parsed.dialect,
    host: parsed.host,
    port: parsed.port ? Number(parsed.port) : DEFAULT_PORT[parsed.dialect],
    user: parsed.user,
    password: parsed.password,
    database: parsed.database,
    ssl: parsed.ssl,
    sslVerify: parsed.sslVerify,
    filePath: parsed.filePath,
  };
}

export interface CandidateFields {
  readonly dialect: Dialect;
  readonly host?: string;
  readonly port?: string | number;
  readonly user?: string;
  readonly password?: string;
  readonly database?: string;
  readonly filePath?: string;
}

/** Builds a candidate from separate fields; undefined when the port is not a valid number. */
export function fromFields(fields: CandidateFields, name: string, origin: string): DiscoveredConnection | undefined {
  const portText = String(fields.port ?? '').trim();
  const port = portText === '' ? DEFAULT_PORT[fields.dialect] : Number(portText);
  if (!isFileDialect(fields.dialect) && !(Number.isInteger(port) && port >= 1 && port <= 65535)) return undefined;
  return {
    name,
    source: '',
    origin,
    dialect: fields.dialect,
    host: isFileDialect(fields.dialect) ? '' : (fields.host ?? '').trim() || 'localhost',
    port: isFileDialect(fields.dialect) ? 0 : port,
    user: (fields.user ?? '').trim(),
    password: fields.password ?? '',
    database: (fields.database ?? '').trim(),
    ssl: false,
    sslVerify: true,
    filePath: fields.filePath ?? '',
  };
}

/** Identity of a candidate (or saved connection) for de-duplication; the password is not part of it. */
export function candidateKey(c: Pick<DiscoveredConnection, 'dialect' | 'host' | 'port' | 'user' | 'database' | 'filePath'>): string {
  return isFileDialect(c.dialect)
    ? `${c.dialect}|${c.filePath}`
    : [c.dialect, c.host.toLowerCase(), c.port, c.user, c.database].join('|');
}

/** A candidate can become a connection: network ones need a user, file databases a file. */
export function isUsable(c: DiscoveredConnection): boolean {
  return isFileDialect(c.dialect) ? c.filePath !== '' : c.user !== '' && c.host !== '';
}

/** Drops unusable and duplicate candidates, keeping the first one (or one that has a password). */
export function dedupeCandidates(candidates: readonly DiscoveredConnection[]): DiscoveredConnection[] {
  const byKey = new Map<string, DiscoveredConnection>();
  for (const c of candidates.filter(isUsable)) {
    const key = candidateKey(c);
    const known = byKey.get(key);
    if (!known || (!known.password && c.password)) byKey.set(key, known ? { ...c, name: known.name, source: known.source } : c);
  }
  return [...byKey.values()];
}

/** "app on localhost" or the file name, for naming candidates. */
export function describeTarget(fields: { dialect: Dialect; host: string; database: string; filePath: string }): string {
  if (isFileDialect(fields.dialect)) return fields.filePath.split(/[\\/]/).pop() || DIALECT_NAME[fields.dialect];
  return fields.database ? `${fields.database} on ${fields.host}` : fields.host;
}

const PRODUCTION = /(?:^|[^a-z])(?:prod|production|live)(?:[^a-z]|$)/i;
const STAGING = /(?:^|[^a-z])(?:stage|staging|preprod|uat)(?:[^a-z]|$)/i;

/**
 * The environment a discovered connection most likely belongs to, from its file, its place in the file and
 * its target (e.g. `.env.production`, Rails `production:`, a Spring `prod` profile, host `prod-db`). Guessing
 * production when unsure is the safe side: it only adds confirmations.
 */
export function guessEnvironment(c: DiscoveredConnection): Environment {
  const text = [c.source, c.origin, c.name, c.host, c.database].join(' ');
  if (PRODUCTION.test(text)) return 'production';
  if (STAGING.test(text)) return 'staging';
  return 'none';
}
