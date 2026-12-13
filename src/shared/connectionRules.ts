/**
 * Field rules for the connection form. Plain functions with no dependencies, so the webview bundle
 * stays small; the extension host adds a schema shape check in connectionSchema.ts.
 */
import { isFileDialect } from './dialects';
import { duckDbFileIssue } from './duckdbFiles';
import type { ConnectionFormValues } from './protocol';

export const NAME_MAX = 64;
/** Connection folders are flat: one level, shown above ungrouped connections. */
export const FOLDER_MAX = 60;
const TEXT_MAX = 255;
const PATH_MAX = 4096;

/** Hostnames, IPv4 and IPv6 addresses. Rejects spaces, schemes, paths and user@host. */
const LABEL = '[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?';
const HOSTNAME = new RegExp(`^${LABEL}(?:\\.${LABEL})*\\.?$`);
/** IPv6 (at least two colons), optionally with a zone such as %en0, optionally in brackets. */
const IPV6_BODY = '(?=[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*:)[0-9A-Fa-f:.]+(?:%[\\w.]+)?';
const IPV6 = new RegExp(`^(?:${IPV6_BODY}|\\[${IPV6_BODY}\\])$`);
const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/]|\\\\)/;
const HOME_PATH = /^~[\\/]/;

/** Field names the form can show an error under. */
export type ConnectionField = keyof ConnectionFormValues;
export type FieldErrors = Partial<Record<ConnectionField, string>>;

function portIssue(raw: string): string | null {
  const text = raw.trim();
  if (text === '') return 'Port is required';
  if (!/^\d+$/.test(text)) return 'Port must be a whole number';
  const n = Number(text);
  return n >= 1 && n <= 65535 ? null : 'Port must be between 1 and 65535';
}

function hostIssue(raw: string, label: string): string | null {
  const text = raw.trim();
  if (text === '') return `${label} is required`;
  if (text.length > 253) return `${label} is too long`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return `Enter only the ${label.toLowerCase()} name, without a scheme such as postgres://`;
  if (text.includes('@')) return `Enter only the ${label.toLowerCase()} name; put the user in its own field`;
  if (text.includes('/')) return `Enter only the ${label.toLowerCase()} name, without a path`;
  if (/^[^:[\]]+:\d+$/.test(text)) return `Put the port in its own field`;
  return HOSTNAME.test(text) || IPV6.test(text) ? null : `${label} is not a valid host name or IP address`;
}

function required(value: string, label: string, max = TEXT_MAX): string | null {
  const text = value.trim();
  if (text === '') return `${label} is required`;
  return text.length > max ? `${label} must be at most ${max} characters` : null;
}

function optionalMax(value: string, label: string, max = TEXT_MAX): string | null {
  return value.trim().length > max ? `${label} must be at most ${max} characters` : null;
}

function pathIssue(value: string, label: string, allowHome: boolean): string | null {
  const text = value.trim();
  if (text === '') return `${label} is required`;
  if (text.length > PATH_MAX) return `${label} path is too long`;
  if (ABSOLUTE_PATH.test(text) || (allowHome && HOME_PATH.test(text))) return null;
  return allowHome ? `${label} must be a full path, or start with ~/` : `${label} must be a full path`;
}

/** Problem with a folder name, or null. Empty means "no folder". */
export function folderIssue(value: string | undefined): string | null {
  const text = (value ?? '').trim();
  if (text.length > FOLDER_MAX) return `Folder must be at most ${FOLDER_MAX} characters`;
  // Control characters would break tree labels and the exported JSON's readability.
  return /[\u0000-\u001f\u007f]/.test(text) ? 'Folder cannot contain control characters' : null;
}

/** The stored spelling of a folder name: trimmed, inner whitespace collapsed; empty for none. */
export function normalizeFolder(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Checks every field and returns one message per invalid field. Used directly by the webview form
 * and, behind a shape check, by the extension host.
 */
export function validateConnectionForm(v: ConnectionFormValues): FieldErrors {
  const errors: FieldErrors = {};
  const add = (field: ConnectionField, issue: string | null) => {
    if (issue && !errors[field]) errors[field] = issue;
  };

  add('name', required(v.name, 'Name', NAME_MAX));
  add('folder', folderIssue(v.folder));

  if (isFileDialect(v.dialect)) {
    add('filePath', pathIssue(v.filePath, v.dialect === 'duckdb' ? 'File' : 'Database file', true));
    if (v.dialect === 'duckdb') add('filePath', duckDbFileIssue(v.filePath));
    return errors;
  }

  add('host', hostIssue(v.host, 'Host'));
  add('port', portIssue(v.port));
  add('user', required(v.user, 'User'));
  // Optional for every dialect: Data Studio lists all databases on the server.
  add('database', optionalMax(v.database, 'Database'));
  add('password', optionalMax(v.password, 'Password', 1024));

  if (v.useSsh) {
    add('sshHost', hostIssue(v.sshHost, 'SSH host'));
    add('sshPort', portIssue(v.sshPort));
    add('sshUser', required(v.sshUser, 'SSH user'));
    if (v.sshAuth === 'privateKey') {
      add('sshKeyPath', pathIssue(v.sshKeyPath, 'Private key file', true));
    }
    add('sshSecret', optionalMax(v.sshSecret, 'SSH secret', 1024));
  }
  return errors;
}

/** Drivers want a bare IPv6 address; "[::1]" is only the URL spelling. */
export function normalizeHost(host: string): string {
  const text = host.trim();
  return /^\[.*\]$/.test(text) ? text.slice(1, -1) : text;
}
