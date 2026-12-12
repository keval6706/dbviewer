/** Turns environment variables (from .env files or docker-compose) into connection candidates. */
import { parseConnectionUrl, type ConnectionUrlOptions } from '../../../shared/connectionUrl';
import { isFileDialect } from '../../../shared/dialects';
import type { Dialect } from '../../../shared/types';
import { describeTarget, fromFields, fromParsedUrl, type DiscoveredConnection } from './candidate';

type Vars = ReadonlyMap<string, string>;

/** Keys that usually hold a whole connection URL. */
const URL_KEY = /^(?:[A-Z0-9_]*_)?(?:DATABASE|DB|POSTGRES(?:QL)?|PG|MYSQL|MARIADB|SQLITE|DUCKDB)(?:_[A-Z0-9_]*)?_?URL(?:_[A-Z0-9_]*)?$|^[A-Z0-9_]*DATABASE_URL[A-Z0-9_]*$/i;

interface Group {
  readonly prefix: string;
  /** Fixed dialect, or null to detect it from a DB_CONNECTION-style key or the port. */
  readonly dialect: Dialect | null;
  /** Without a host, only container-style groups (POSTGRES_*, MYSQL_*) are offered, on localhost. */
  readonly needsHost: boolean;
}

const GROUPS: readonly Group[] = [
  { prefix: 'DB_', dialect: null, needsHost: true },
  { prefix: 'DATABASE_', dialect: null, needsHost: true },
  { prefix: 'PG', dialect: 'postgres', needsHost: false },
  { prefix: 'POSTGRES_', dialect: 'postgres', needsHost: false },
  { prefix: 'POSTGRESQL_', dialect: 'postgres', needsHost: true },
  { prefix: 'MYSQL_', dialect: 'mysql', needsHost: false },
  { prefix: 'MARIADB_', dialect: 'mysql', needsHost: false },
];

const FIELD_KEYS = {
  host: ['HOST', 'HOSTNAME', 'SERVER'],
  port: ['PORT'],
  user: ['USER', 'USERNAME'],
  password: ['PASSWORD', 'PASS'],
  database: ['DATABASE', 'DB', 'NAME', 'DBNAME'],
} as const;

const DIALECT_KEYS = ['CONNECTION', 'DIALECT', 'TYPE', 'ENGINE', 'DRIVER', 'ADAPTER', 'CLIENT'];

function pick(vars: Vars, prefix: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = vars.get(`${prefix}${name}`);
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

/** "pgsql", "postgresql", "django.db.backends.mysql", "sqlite3", ... */
export function dialectFromName(text: string): Dialect | undefined {
  const lower = text.toLowerCase();
  if (/postgres|pgsql|psql|\bpg\b|postgis|timescale/.test(lower)) return 'postgres';
  if (/mysql|maria|percona|trilogy/.test(lower)) return 'mysql';
  if (/sqlite/.test(lower)) return 'sqlite';
  if (/duckdb/.test(lower)) return 'duckdb';
  return undefined;
}

function groupDialect(group: Group, vars: Vars, port: string | undefined): Dialect | undefined {
  if (group.dialect) return group.dialect;
  const named = pick(vars, group.prefix, DIALECT_KEYS);
  if (named) return dialectFromName(named);
  return port === '3306' ? 'mysql' : 'postgres';
}

function urlCandidates(vars: Vars, options: ConnectionUrlOptions): DiscoveredConnection[] {
  return [...vars.entries()].flatMap(([key, value]) => {
    if (!URL_KEY.test(key) || !value) return [];
    const parsed = parseConnectionUrl(value, options);
    return parsed.ok ? [fromParsedUrl(parsed.value, describeTarget(parsed.value), key)] : [];
  });
}

/** Container images default the user: postgres for Postgres, root (with the root password) for MySQL. */
function containerDefaults(group: Group, vars: Vars): { user?: string; password?: string; database?: string } {
  if (group.prefix === 'POSTGRES_' && vars.has('POSTGRES_PASSWORD')) {
    const user = vars.get('POSTGRES_USER') || 'postgres';
    return { user, database: vars.get('POSTGRES_DB') || user };
  }
  if (group.prefix === 'MYSQL_' || group.prefix === 'MARIADB_') {
    const root = vars.get(`${group.prefix}ROOT_PASSWORD`);
    if (!vars.get(`${group.prefix}USER`) && root) return { user: 'root', password: root };
  }
  return {};
}

function groupCandidate(group: Group, vars: Vars, options: ConnectionUrlOptions): DiscoveredConnection | undefined {
  const host = pick(vars, group.prefix, FIELD_KEYS.host);
  const defaults = containerDefaults(group, vars);
  const user = pick(vars, group.prefix, FIELD_KEYS.user) ?? defaults.user;
  const database = pick(vars, group.prefix, FIELD_KEYS.database) ?? defaults.database;
  if (group.needsHost ? !host : !host && !user) return undefined;
  const port = pick(vars, group.prefix, FIELD_KEYS.port);
  const dialect = groupDialect(group, vars, port);
  if (!dialect) return undefined;
  if (isFileDialect(dialect)) {
    const file = database ?? '';
    const parsed = file ? parseConnectionUrl(`${dialect}:${file.startsWith('/') ? `//${file}` : file}`, options) : undefined;
    return parsed?.ok ? fromFields({ dialect, filePath: parsed.value.filePath }, describeTarget(parsed.value), `${group.prefix}*`) : undefined;
  }
  const fields = { dialect, host, port, user, password: pick(vars, group.prefix, FIELD_KEYS.password) ?? defaults.password, database };
  return fromFields(fields, describeTarget({ dialect, host: host || 'localhost', database: database ?? '', filePath: '' }), `${group.prefix}*`);
}

/** Every candidate in a set of environment variables: URL keys first, then DB_HOST-style groups. */
export function candidatesFromEnv(vars: Vars, options: ConnectionUrlOptions = {}): DiscoveredConnection[] {
  const groups = GROUPS.flatMap((group) => {
    const candidate = groupCandidate(group, vars, options);
    return candidate ? [candidate] : [];
  });
  return [...urlCandidates(vars, options), ...groups];
}
