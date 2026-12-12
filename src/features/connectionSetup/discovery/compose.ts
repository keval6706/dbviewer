/** Finds PostgreSQL and MySQL/MariaDB services with a published port in docker-compose files. */
import { isFileDialect } from '../../../shared/dialects';
import type { Dialect } from '../../../shared/types';
import { DEFAULT_PORT, fromFields, type DiscoveredConnection } from './candidate';
import { interpolate } from './dotenv';
import { dialectFromName } from './envCandidates';
import { isYamlMap, parseYamlDocuments, yamlGet, yamlText, type YamlValue } from './miniYaml';

type Vars = ReadonlyMap<string, string>;

/** environment: as a map or as a list of "KEY=value" strings; values are interpolated from `dotEnv`. */
function environmentOf(service: YamlValue, dotEnv: Vars): Map<string, string> {
  const raw = yamlGet(service, 'environment');
  const pairs: [string, string][] = Array.isArray(raw)
    ? raw.flatMap((item) => {
        const text = yamlText(item);
        const eq = text.indexOf('=');
        return eq > 0 ? [[text.slice(0, eq).trim(), text.slice(eq + 1)] as [string, string]] : [];
      })
    : isYamlMap(raw)
      ? Object.entries(raw).map(([key, value]) => [key, yamlText(value)] as [string, string])
      : [];
  return new Map(pairs.map(([key, value]) => [key, interpolate(value, dotEnv)]));
}

interface Published {
  readonly host: string;
  readonly port: number;
}

/** "5433:5432", "127.0.0.1:5433:5432", "5433:5432/tcp", or the long form {target, published, host_ip}. */
function publishedPort(entry: YamlValue, target: number, dotEnv: Vars): Published | undefined {
  if (isYamlMap(entry)) {
    const published = Number(interpolate(yamlText(entry.published), dotEnv));
    const hostIp = interpolate(yamlText(entry.host_ip), dotEnv);
    return Number(interpolate(yamlText(entry.target), dotEnv)) === target && Number.isInteger(published) && published > 0
      ? { host: hostIp, port: published }
      : undefined;
  }
  const text = interpolate(yamlText(entry), dotEnv).replace(/\/(tcp|udp)$/, '');
  const match = /^(?:\[?([0-9A-Fa-f.:]+?)\]?:)?(\d+):(\d+)$/.exec(text);
  if (!match || Number(match[3]) !== target) return undefined;
  return { host: match[1] ?? '', port: Number(match[2]) };
}

function dialectOfService(name: string, service: YamlValue): Dialect | undefined {
  const image = yamlText(yamlGet(service, 'image'));
  const dialect = dialectFromName(image || name);
  return !dialect || isFileDialect(dialect) ? undefined : dialect;
}

function credentials(dialect: Dialect, env: Map<string, string>): { user: string; password: string; database: string } {
  if (dialect === 'postgres') {
    const user = env.get('POSTGRES_USER') || 'postgres';
    return { user, password: env.get('POSTGRES_PASSWORD') ?? '', database: env.get('POSTGRES_DB') || user };
  }
  const get = (key: string) => env.get(`MYSQL_${key}`) || env.get(`MARIADB_${key}`) || '';
  const user = get('USER');
  return user
    ? { user, password: get('PASSWORD'), database: get('DATABASE') }
    : { user: 'root', password: get('ROOT_PASSWORD'), database: get('DATABASE') };
}

function serviceCandidate(name: string, service: YamlValue, dotEnv: Vars): DiscoveredConnection | undefined {
  const dialect = dialectOfService(name, service);
  if (!dialect) return undefined;
  const ports = yamlGet(service, 'ports');
  const published = (Array.isArray(ports) ? ports : [])
    .map((entry) => publishedPort(entry, DEFAULT_PORT[dialect], dotEnv))
    .find((p) => p !== undefined);
  // Without a published port the database is reachable only from other containers.
  if (!published) return undefined;
  const host = published.host && published.host !== '0.0.0.0' && published.host !== '::' ? published.host : 'localhost';
  const env = environmentOf(service, dotEnv);
  return fromFields({ dialect, host, port: published.port, ...credentials(dialect, env) }, `${name} (docker compose)`, `service ${name}`);
}

/** Candidates from a compose file. `dotEnv` is the .env next to it, used for ${VAR} substitution. */
export function candidatesFromCompose(text: string, dotEnv: Vars = new Map()): DiscoveredConnection[] {
  return parseYamlDocuments(text).flatMap((doc) => {
    const services = yamlGet(doc, 'services');
    if (!isYamlMap(services)) return [];
    return Object.entries(services).flatMap(([name, service]) => {
      const candidate = serviceCandidate(name, service, dotEnv);
      return candidate ? [candidate] : [];
    });
  });
}
