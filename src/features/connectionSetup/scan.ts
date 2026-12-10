/**
 * Scans workspace folders for files that describe databases. File contents are secrets (they hold
 * passwords): they are parsed in memory and never logged.
 */
import { userInfo } from 'node:os';
import { resolve } from 'node:path';
import * as vscode from 'vscode';
import { log } from '../../util/log';
import type { DiscoveredConnection } from './discovery/candidate';
import { parseDotEnv } from './discovery/dotenv';
import { DISCOVERY_EXCLUDE, DISCOVERY_GLOB, discoverInText, discoveryFileKind, type DiscoveryFileKind } from './discovery/index';

const MAX_FILES = 100;
const MAX_FILE_BYTES = 256 * 1024;

const decoder = new TextDecoder('utf-8');

/** File text, or undefined when missing, unreadable or too large. */
async function readSmall(uri: vscode.Uri): Promise<string | undefined> {
  try {
    const info = await vscode.workspace.fs.stat(uri);
    if (info.type !== vscode.FileType.File || info.size > MAX_FILE_BYTES) return undefined;
    return decoder.decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

function osUser(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

/** The folder whose .env applies and against which relative SQLite paths resolve. */
function baseFolder(kind: DiscoveryFileKind, uri: vscode.Uri): vscode.Uri {
  const folder = vscode.Uri.joinPath(uri, '..');
  // config/database.yml belongs to the Rails project one level up.
  return kind === 'rails' ? vscode.Uri.joinPath(folder, '..') : folder;
}

export async function scanWorkspace(token?: vscode.CancellationToken): Promise<DiscoveredConnection[]> {
  const files = await vscode.workspace.findFiles(DISCOVERY_GLOB, DISCOVERY_EXCLUDE, MAX_FILES, token);
  const envCache = new Map<string, Promise<ReadonlyMap<string, string>>>();
  const envOf = (folder: vscode.Uri) => {
    const key = folder.toString();
    if (!envCache.has(key)) {
      envCache.set(key, readSmall(vscode.Uri.joinPath(folder, '.env')).then((text) => (text ? parseDotEnv(text) : new Map())));
    }
    return envCache.get(key) as Promise<ReadonlyMap<string, string>>;
  };
  const defaultUser = osUser();
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const found: DiscoveredConnection[] = [];
  for (const uri of sorted) {
    if (token?.isCancellationRequested) break;
    const kind = discoveryFileKind(uri.path);
    const text = kind ? await readSmall(uri) : undefined;
    if (!kind || text === undefined) continue;
    const base = baseFolder(kind, uri);
    const source = vscode.workspace.asRelativePath(uri);
    try {
      const env = kind === 'env' ? new Map<string, string>() : await envOf(base);
      const candidates = discoverInText(kind, text, { env, defaultUser, resolveRelative: (p) => resolve(base.fsPath, p) });
      found.push(...candidates.map((c) => ({ ...c, source })));
    } catch (error) {
      // Only the path and error type: the message could quote file contents.
      log.warn(`Skipped ${source} while looking for connections (${error instanceof Error ? error.name : 'error'})`);
    }
  }
  log.info(`Workspace scan: ${files.length} file(s) checked, ${found.length} connection(s) found`);
  return found;
}
