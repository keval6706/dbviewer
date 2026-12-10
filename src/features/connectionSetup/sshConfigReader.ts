/** Reads ~/.ssh/config (and simple Include directives) for SSH host suggestions. Never throws. */
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { SshHostSuggestion } from '../../shared/protocol';
import { log } from '../../util/log';
import { mergeSshHosts, parseSshConfig } from './sshConfig';

const MAX_FILE_BYTES = 512 * 1024;
const MAX_DEPTH = 3;
const MAX_FILES = 32;

/** Expands ~ and makes paths relative to ~/.ssh, as OpenSSH does for Include. */
function resolveInclude(pattern: string, sshDir: string): string {
  if (pattern.startsWith('~/')) return join(homedir(), pattern.slice(2));
  return isAbsolute(pattern) ? pattern : join(sshDir, pattern);
}

/** Supports wildcards in the last path segment only ("config.d/*"), which covers common setups. */
async function expand(path: string): Promise<string[]> {
  const name = basename(path);
  if (!/[*?]/.test(name)) return [path];
  const pattern = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  const entries = await readdir(dirname(path)).catch(() => [] as string[]);
  return entries.filter((e) => pattern.test(e)).sort().map((e) => join(dirname(path), e));
}

async function readSmall(path: string): Promise<string | undefined> {
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile() || info.size > MAX_FILE_BYTES) return undefined;
  return readFile(path, 'utf8').catch(() => undefined);
}

/** Host suggestions from the user's SSH config; empty when there is none or it cannot be read. */
export async function readSshHosts(configPath = join(homedir(), '.ssh', 'config')): Promise<SshHostSuggestion[]> {
  const sshDir = dirname(configPath);
  const lists: SshHostSuggestion[][] = [];
  const visited = new Set<string>();
  const visit = async (path: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || visited.has(path) || visited.size >= MAX_FILES) return;
    visited.add(path);
    const text = await readSmall(path);
    if (text === undefined) return;
    const parsed = parseSshConfig(text);
    lists.push([...parsed.hosts]);
    for (const include of parsed.includes) {
      for (const file of await expand(resolveInclude(include, sshDir))) await visit(file, depth + 1);
    }
  };
  try {
    await visit(configPath, 0);
  } catch (error) {
    log.warn(`Could not read SSH config: ${error instanceof Error ? error.message : String(error)}`);
  }
  return mergeSshHosts(lists);
}
