/**
 * Import and export of connection settings as JSON. Exports never contain passwords or SSH secrets
 * (they live only in SecretStorage); imports ignore any secret-looking field and get fresh ids.
 */
import { validateConnection, type ConnectionConfig } from '../../connections/model';
import { NAME_MAX } from '../../shared/connectionRules';

export const EXPORT_FORMAT = 'data-studio-connections';
export const EXPORT_VERSION = 1;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
const IMPORT_MAX_CONNECTIONS = 1000;

/** The settings kept in an export: everything except the id. */
const FIELDS = ['name', 'folder', 'dialect', 'host', 'port', 'user', 'database', 'ssl', 'sslVerify', 'filePath', 'environment', 'readOnly'] as const;
const SSH_FIELDS = ['host', 'port', 'user', 'auth', 'privateKeyPath'] as const;

export type ExportedConnection = Omit<ConnectionConfig, 'id'>;

export interface ExportFile {
  readonly format: typeof EXPORT_FORMAT;
  readonly version: number;
  readonly exportedAt: string;
  readonly connections: readonly ExportedConnection[];
}

function pickFields<K extends string>(source: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, unknown>> {
  return Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]])) as Partial<Record<K, unknown>>;
}

/** Copies only known, non-secret fields, so nothing unexpected is written or read. */
function stripToSettings(entry: Record<string, unknown>): Record<string, unknown> {
  const ssh = entry.ssh && typeof entry.ssh === 'object' ? pickFields(entry.ssh as Record<string, unknown>, SSH_FIELDS) : null;
  return { ...pickFields(entry, FIELDS), ssh };
}

export function buildExport(configs: readonly ConnectionConfig[], now: Date = new Date()): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    connections: configs.map((c) => stripToSettings(c as unknown as Record<string, unknown>) as unknown as ExportedConnection),
  };
}

export class ImportError extends Error {}

export interface ParsedImport {
  readonly connections: readonly ConnectionConfig[];
  /** Entries that failed validation, with the reasons, for the summary message. */
  readonly invalid: readonly { readonly name: string; readonly errors: readonly string[] }[];
}

function entriesOf(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') throw new ImportError('The file does not contain Data Studio connections.');
  const file = data as Record<string, unknown>;
  if (file.format !== undefined && file.format !== EXPORT_FORMAT) throw new ImportError('The file is not a Data Studio connections export.');
  if (typeof file.version === 'number' && file.version > EXPORT_VERSION) {
    throw new ImportError(`The file was exported by a newer version of Data Studio (format ${file.version}). Update the extension and try again.`);
  }
  if (!Array.isArray(file.connections)) throw new ImportError('The file has no "connections" list.');
  return file.connections;
}

/** Parses and validates an export file. Every connection gets a new id from `newId`. */
export function parseImport(text: string, newId: () => string): ParsedImport {
  if (text.length > IMPORT_MAX_BYTES) throw new ImportError('The file is too large to be a connections export.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('The file is not valid JSON.');
  }
  const entries = entriesOf(data);
  if (entries.length > IMPORT_MAX_CONNECTIONS) throw new ImportError(`The file has more than ${IMPORT_MAX_CONNECTIONS} connections.`);
  const connections: ConnectionConfig[] = [];
  const invalid: { name: string; errors: string[] }[] = [];
  entries.forEach((entry, index) => {
    const record = entry && typeof entry === 'object' ? stripToSettings(entry as Record<string, unknown>) : {};
    const result = validateConnection({ ...record, id: newId() });
    if (result.ok) connections.push(result.value);
    else invalid.push({ name: typeof record.name === 'string' && record.name ? record.name : `#${index + 1}`, errors: result.errors });
  });
  return { connections, invalid };
}

const nameKey = (name: string): string => name.trim().toLowerCase();

/** Names of incoming connections that already exist (case-insensitive). */
export function duplicateNames(existing: readonly ConnectionConfig[], incoming: readonly ConnectionConfig[]): string[] {
  const taken = new Set(existing.map((c) => nameKey(c.name)));
  return incoming.filter((c) => taken.has(nameKey(c.name))).map((c) => c.name);
}

/** `name`, or "name (2)", "name (3)"… so it is unique among `taken` (lower-cased names) and fits NAME_MAX. */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(nameKey(name))) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${name.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
}

export type DuplicateMode = 'skip' | 'copy';

/** Which connections to add: duplicates by name are skipped, or added under a numbered name. */
export function planImport(
  existing: readonly ConnectionConfig[],
  incoming: readonly ConnectionConfig[],
  mode: DuplicateMode,
): { readonly toAdd: ConnectionConfig[]; readonly skipped: string[] } {
  const taken = new Set(existing.map((c) => nameKey(c.name)));
  const toAdd: ConnectionConfig[] = [];
  const skipped: string[] = [];
  for (const config of incoming) {
    if (taken.has(nameKey(config.name)) && mode === 'skip') {
      skipped.push(config.name);
      continue;
    }
    const name = uniqueName(config.name, taken);
    taken.add(nameKey(name));
    toAdd.push(name === config.name ? config : { ...config, name });
  }
  return { toAdd, skipped };
}
