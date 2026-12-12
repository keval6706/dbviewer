/** Rails config/database.yml and Spring application.properties / application.yml. */
import { parseConnectionUrl, type ConnectionUrlOptions } from '../../../shared/connectionUrl';
import { isFileDialect } from '../../../shared/dialects';
import { describeTarget, fromFields, fromParsedUrl, type DiscoveredConnection } from './candidate';
import { dialectFromName } from './envCandidates';
import { isYamlMap, parseYamlDocuments, yamlText, type YamlMap, type YamlValue } from './miniYaml';

type Vars = ReadonlyMap<string, string>;

export interface FrameworkOptions extends ConnectionUrlOptions {
  /** Variables from the project's .env, used for ENV[...] and ${...} references. */
  readonly env?: Vars;
  /** Rails connects as the OS user when database.yml names none. */
  readonly defaultUser?: string;
}

/** Replaces <%= ENV['X'] %>, <%= ENV.fetch("X") { "d" } %> and <%= ENV.fetch("X", "d") %> with values or defaults. */
function evaluateErb(text: string, env: Vars): string {
  return text.replace(/<%=\s*(.*?)\s*%>/g, (_m, code: string) => {
    const match = /ENV(?:\[\s*["'](\w+)["']\s*\]|\.fetch\(\s*["'](\w+)["']\s*(?:,\s*["']?([^"')]*)["']?\s*)?\)(?:\s*\{\s*["']?([^"'}]*)["']?\s*\})?)/.exec(code);
    if (!match) return '';
    const name = match[1] ?? match[2];
    return env.get(name) ?? match[3] ?? match[4] ?? '';
  });
}

function railsEntry(envName: string, config: YamlMap, options: FrameworkOptions): DiscoveredConnection | undefined {
  const get = (key: string) => yamlText(config[key]).trim();
  const origin = `${envName} environment`;
  if (get('url')) {
    const parsed = parseConnectionUrl(get('url'), options);
    return parsed.ok ? fromParsedUrl(parsed.value, `${describeTarget(parsed.value)} (Rails ${envName})`, origin) : undefined;
  }
  const dialect = dialectFromName(get('adapter'));
  if (!dialect) return undefined;
  const name = (target: string) => `${target} (Rails ${envName})`;
  if (isFileDialect(dialect)) {
    const parsed = get('database') ? parseConnectionUrl(`${dialect}:${get('database').startsWith('/') ? '//' : ''}${get('database')}`, options) : undefined;
    return parsed?.ok ? fromFields({ dialect, filePath: parsed.value.filePath }, name(describeTarget(parsed.value)), origin) : undefined;
  }
  const host = get('host') || 'localhost';
  const fields = {
    dialect,
    host,
    port: get('port'),
    user: get('username') || (dialect === 'mysql' ? 'root' : options.defaultUser ?? ''),
    password: get('password'),
    database: get('database'),
  };
  return fromFields(fields, name(describeTarget({ dialect, host, database: fields.database, filePath: '' })), origin);
}

/** Candidates from Rails' config/database.yml, one per environment. */
export function candidatesFromRails(text: string, options: FrameworkOptions = {}): DiscoveredConnection[] {
  const doc = parseYamlDocuments(evaluateErb(text, options.env ?? new Map()))[0];
  if (!isYamlMap(doc)) return [];
  return Object.entries(doc).flatMap(([envName, config]) => {
    // Entries such as "default: &default" hold shared settings, and multi-database setups nest one level.
    if (!isYamlMap(config) || envName === 'default') return [];
    const nested = Object.entries(config).filter(([, v]) => isYamlMap(v)) as [string, YamlMap][];
    const entries = 'adapter' in config || 'url' in config ? [railsEntry(envName, config, options)] : nested.map(([db, c]) => railsEntry(`${envName} ${db}`, c, options));
    return entries.filter((e): e is DiscoveredConnection => e !== undefined);
  });
}

/** Resolves Spring's ${NAME:default} placeholders from the .env variables. */
function springValue(text: string, env: Vars): string {
  return text.replace(/\$\{([^}:]+)(?::([^}]*))?\}/g, (_m, name: string, fallback?: string) => env.get(name.trim()) ?? fallback ?? '');
}

function flatten(value: YamlValue, prefix: string, out: Map<string, string>): void {
  if (isYamlMap(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else if (typeof value === 'string' && !out.has(prefix)) {
    out.set(prefix, value);
  }
}

function springCandidate(props: Map<string, string>, origin: string, options: FrameworkOptions): DiscoveredConnection | undefined {
  const env = options.env ?? new Map();
  const get = (key: string) => springValue(props.get(key) ?? '', env).trim();
  const url = get('spring.datasource.url') || get('spring.r2dbc.url').replace(/^r2dbc:/, '');
  if (!url) return undefined;
  const parsed = parseConnectionUrl(url, options);
  if (!parsed.ok) return undefined;
  const value = { ...parsed.value, user: get('spring.datasource.username') || get('spring.r2dbc.username') || parsed.value.user };
  const password = get('spring.datasource.password') || get('spring.r2dbc.password') || parsed.value.password;
  return fromParsedUrl({ ...value, password }, `${describeTarget(value)} (Spring)`, origin);
}

/** Candidates from application.properties. */
export function candidatesFromSpringProperties(text: string, options: FrameworkOptions = {}): DiscoveredConnection[] {
  const props = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([^#!=:\s][^=:\s]*)\s*[=:]\s*(.*?)\s*$/.exec(line);
    if (match && !props.has(match[1])) props.set(match[1], match[2]);
  }
  const candidate = springCandidate(props, 'spring.datasource', options);
  return candidate ? [candidate] : [];
}

/** Candidates from application.yml, one per document (profile). */
export function candidatesFromSpringYaml(text: string, options: FrameworkOptions = {}): DiscoveredConnection[] {
  return parseYamlDocuments(text).flatMap((doc) => {
    const props = new Map<string, string>();
    flatten(doc, '', props);
    const profile = props.get('spring.config.activate.on-profile') ?? props.get('spring.profiles');
    const candidate = springCandidate(props, profile ? `profile ${profile}` : 'spring.datasource', options);
    return candidate ? [candidate] : [];
  });
}
