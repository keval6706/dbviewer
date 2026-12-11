/** Names for connections created when a SQLite file is opened from the Explorer. */
import { basename, dirname } from 'node:path';
import { NAME_MAX } from '../../shared/connectionRules';

const MAX_ATTEMPTS = 1000;

function fit(text: string, suffix: string): string {
  return `${text.slice(0, Math.max(1, NAME_MAX - suffix.length)).trimEnd()}${suffix}`;
}

/**
 * A free connection name for a file: "finance.db", then "finance.db (data)" with the parent folder,
 * then "finance.db (data 2)", … Names are compared without regard to case.
 */
export function uniqueFileConnectionName(filePath: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const base = basename(filePath).trim() || 'SQLite database';
  const parent = basename(dirname(filePath)).trim();
  const candidates = [fit(base, ''), ...(parent ? [fit(base, ` (${parent})`)] : [])];
  const free = candidates.find((c) => !taken.has(c.toLowerCase()));
  if (free) return free;
  const label = parent || 'copy';
  for (let n = 2; n <= MAX_ATTEMPTS; n++) {
    const candidate = fit(base, ` (${label} ${n})`);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  throw new Error('Could not find a free name for this database; rename some connections and try again.');
}
