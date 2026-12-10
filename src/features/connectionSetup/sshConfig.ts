/**
 * Parses OpenSSH client config (~/.ssh/config) into host suggestions for the connection form.
 * Only concrete aliases are offered: patterns with wildcards or negations are skipped, and their
 * settings are used as fallbacks only when the "Host *" block sets them.
 */
import type { SshHostSuggestion } from '../../shared/protocol';

export interface ParsedSshConfig {
  readonly hosts: readonly SshHostSuggestion[];
  /** Include directives, in order, as written (paths may be relative to ~/.ssh or contain *). */
  readonly includes: readonly string[];
}

interface Block {
  readonly patterns: readonly string[];
  readonly settings: Map<string, string>;
}

const WANTED = new Set(['hostname', 'user', 'port', 'identityfile']);
const MAX_HOSTS = 500;

/** "Key value", "Key=value" or "Key = value"; values may be double-quoted. */
function splitLine(line: string): { key: string; value: string } | null {
  const match = /^\s*([A-Za-z]+)\s*(?:=\s*|\s+)(.*?)\s*$/.exec(line);
  if (!match) return null;
  const raw = match[2];
  const value = raw.startsWith('"') ? raw.slice(1, raw.indexOf('"', 1) > 0 ? raw.indexOf('"', 1) : undefined) : raw.split(/\s+#/)[0];
  return { key: match[1].toLowerCase(), value: value.trim() };
}

function isConcrete(pattern: string): boolean {
  return pattern !== '' && !/[*?!]/.test(pattern);
}

function blocksOf(text: string): { blocks: Block[]; includes: string[] } {
  const blocks: Block[] = [];
  const includes: string[] = [];
  // Settings before the first Host line apply to every host, like "Host *".
  let current: Block | null = { patterns: ['*'], settings: new Map() };
  blocks.push(current);
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const entry = splitLine(line);
    if (!entry) continue;
    if (entry.key === 'host') {
      current = { patterns: entry.value.split(/\s+/).map((p) => p.replace(/^"|"$/g, '')), settings: new Map() };
      blocks.push(current);
    } else if (entry.key === 'match') {
      // Match conditions cannot be evaluated here; ignore its settings.
      current = null;
    } else if (entry.key === 'include') {
      includes.push(...entry.value.split(/\s+/).filter(Boolean));
    } else if (current && WANTED.has(entry.key) && !current.settings.has(entry.key)) {
      // OpenSSH uses the first value it sees for each setting.
      current.settings.set(entry.key, entry.value);
    }
  }
  return { blocks, includes };
}

function suggestion(alias: string, own: Map<string, string>, fallback: Map<string, string>): SshHostSuggestion {
  const get = (key: string) => own.get(key) ?? fallback.get(key) ?? '';
  const hostName = get('hostname');
  const port = get('port');
  return {
    alias,
    // %h tokens and the like cannot be expanded here; the alias is the best guess then.
    hostName: hostName && !hostName.includes('%') ? hostName : alias,
    user: get('user').includes('%') ? '' : get('user'),
    port: /^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535 ? port : '',
    identityFile: get('identityfile').includes('%') ? '' : get('identityfile'),
  };
}

/** Parses one config file's text. The first block for an alias wins, as in OpenSSH. */
export function parseSshConfig(text: string): ParsedSshConfig {
  const { blocks, includes } = blocksOf(text);
  const fallback = new Map<string, string>();
  for (const block of blocks.filter((b) => b.patterns.includes('*'))) {
    for (const [key, value] of block.settings) if (!fallback.has(key)) fallback.set(key, value);
  }
  const seen = new Set<string>();
  const hosts: SshHostSuggestion[] = [];
  for (const block of blocks) {
    for (const alias of block.patterns.filter(isConcrete)) {
      if (seen.has(alias) || hosts.length >= MAX_HOSTS) continue;
      seen.add(alias);
      hosts.push(suggestion(alias, block.settings, fallback));
    }
  }
  return { hosts, includes };
}

/** Joins suggestions from several files, keeping the first entry for each alias. */
export function mergeSshHosts(lists: readonly (readonly SshHostSuggestion[])[]): SshHostSuggestion[] {
  const seen = new Set<string>();
  return lists.flat().filter((h) => !seen.has(h.alias) && Boolean(seen.add(h.alias))).slice(0, MAX_HOSTS);
}
