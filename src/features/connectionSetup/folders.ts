/** Pure helpers for connection folders: grouping for the tree, moving and renaming. */
import type { ConnectionConfig } from '../../connections/model';
import { folderIssue, normalizeFolder } from '../../shared/connectionRules';

const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** Folder names in use, sorted, without duplicates. */
export function listFolders(configs: readonly ConnectionConfig[]): string[] {
  return [...new Set(configs.flatMap((c) => (c.folder ? [c.folder] : [])))].sort(byName);
}

/** Connections directly in a folder (or ungrouped ones for ''), sorted by name. */
export function connectionsIn(configs: readonly ConnectionConfig[], folder: string): ConnectionConfig[] {
  return configs.filter((c) => (c.folder ?? '') === folder).sort((a, b) => byName(a.name, b.name));
}

/** A copy of the config in another folder; '' removes it from its folder. */
export function withFolder(config: ConnectionConfig, folder: string): ConnectionConfig {
  const { folder: _old, ...rest } = config;
  const name = normalizeFolder(folder);
  return name ? { ...rest, folder: name } : rest;
}

/** Checks a folder name typed by the user; null when it is acceptable (empty allowed only if allowEmpty). */
export function folderNameIssue(value: string, allowEmpty: boolean): string | null {
  const name = normalizeFolder(value);
  if (!name && !allowEmpty) return 'Enter a folder name';
  return folderIssue(name);
}

/** The configs that change when the given connections move to `folder`. */
export function moveToFolder(configs: readonly ConnectionConfig[], ids: readonly string[], folder: string): ConnectionConfig[] {
  const target = normalizeFolder(folder);
  return configs.filter((c) => ids.includes(c.id) && (c.folder ?? '') !== target).map((c) => withFolder(c, target));
}

/** The configs that change when a folder is renamed. Renaming onto an existing folder merges the two. */
export function renameFolder(configs: readonly ConnectionConfig[], from: string, to: string): ConnectionConfig[] {
  const target = normalizeFolder(to);
  if (!target || target === from) return [];
  return configs.filter((c) => c.folder === from).map((c) => withFolder(c, target));
}
