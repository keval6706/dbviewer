/** Naming for "Duplicate Connection": "<name> (copy)", then "(copy 2)", "(copy 3)", … */
import { NAME_MAX } from '../../shared/connectionRules';

const MAX_ATTEMPTS = 1000;

/** A name not yet used by any connection (compared without regard to case), at most NAME_MAX characters. */
export function uniqueCopyName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const base = name.trim() || 'Connection';
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    const suffix = n === 1 ? ' (copy)' : ` (copy ${n})`;
    const candidate = `${base.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  throw new Error('Could not find a free name for the copy; rename some connections and try again.');
}
