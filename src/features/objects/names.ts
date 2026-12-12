/** Validation of names and SQL fragments typed by the user. Pure, unit-tested. */
import type { Dialect } from '../../shared/types';

/** PostgreSQL truncates identifiers longer than NAMEDATALEN - 1 bytes. */
export const PG_MAX_IDENTIFIER_BYTES = 63;
/** MySQL/MariaDB limit for database, table, column, index and constraint names. */
export const MYSQL_MAX_IDENTIFIER_CHARS = 64;
/** SQLite and DuckDB have no limit; this only stops accidental pastes. */
export const SQLITE_MAX_IDENTIFIER_CHARS = 1024;

/** What a name is for; MySQL database and table names are also directory/file names and have extra rules. */
export type NameUse = 'database' | 'schema' | 'table' | 'other';

/** Returns an error message for an invalid name, or undefined when it is fine. */
export function validateName(dialect: Dialect, name: string, use: NameUse = 'other'): string | undefined {
  if (name.trim().length === 0) {
    return 'Enter a name.';
  }
  if (name.includes('\0')) {
    return 'Names cannot contain NUL characters.';
  }
  if (name !== name.trim()) {
    return 'Remove the spaces at the start or end of the name.';
  }
  if (dialect === 'postgres') {
    const bytes = Buffer.byteLength(name, 'utf8');
    return bytes > PG_MAX_IDENTIFIER_BYTES
      ? `PostgreSQL names are at most ${PG_MAX_IDENTIFIER_BYTES} bytes; this one is ${bytes}.`
      : undefined;
  }
  if (dialect === 'mysql') {
    if ([...name].length > MYSQL_MAX_IDENTIFIER_CHARS) {
      return `MySQL names are at most ${MYSQL_MAX_IDENTIFIER_CHARS} characters.`;
    }
    if ((use === 'database' || use === 'schema' || use === 'table') && /[/\\.]/.test(name)) {
      return 'MySQL database and table names cannot contain "/", "\\" or ".".';
    }
    return undefined;
  }
  return name.length > SQLITE_MAX_IDENTIFIER_CHARS ? `Names are at most ${SQLITE_MAX_IDENTIFIER_CHARS} characters here.` : undefined;
}

/** Validates a new name that must also differ from the current one. */
export function validateNewName(dialect: Dialect, name: string, current: string, use: NameUse = 'other'): string | undefined {
  return validateName(dialect, name, use) ?? (name === current ? 'Enter a different name.' : undefined);
}

/** A bare option word such as an encoding, character set or collation: letters, digits, "_" and "-". */
export function validateOptionWord(value: string): string | undefined {
  return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? undefined : 'Use only letters, digits, "_" and "-".';
}

/**
 * Checks a fragment that is put into a statement as typed (a column type or default expression).
 * It may contain string literals, but no statement separators or comments outside them, and
 * parentheses must balance, so the fragment cannot end the statement and start another one.
 */
export function validateSqlFragment(dialect: Dialect, text: string, what: string): string | undefined {
  if (text.trim().length === 0) {
    return `Enter the ${what}.`;
  }
  if (text.includes('\0')) {
    return `The ${what} cannot contain NUL characters.`;
  }
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (quote) {
      if (dialect === 'mysql' && char === '\\') {
        i++;
      } else if (char === quote && next === quote) {
        i++;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
    } else if (char === ';') {
      return `The ${what} cannot contain ";".`;
    } else if ((char === '-' && next === '-') || (char === '/' && next === '*') || (dialect === 'mysql' && char === '#')) {
      return `The ${what} cannot contain comments.`;
    } else if (char === '(') {
      depth++;
    } else if (char === ')' && --depth < 0) {
      return `The ${what} has an unmatched ")".`;
    }
  }
  if (quote) {
    return `The ${what} has an unclosed ${quote}.`;
  }
  return depth === 0 ? undefined : `The ${what} has an unmatched "(".`;
}

/** Shortens a generated name to the dialect's limit, keeping it valid. */
export function fitName(dialect: Dialect, name: string): string {
  if (dialect === 'postgres') {
    let result = name;
    while (Buffer.byteLength(result, 'utf8') > PG_MAX_IDENTIFIER_BYTES) {
      result = [...result].slice(0, -1).join('');
    }
    return result;
  }
  const max = dialect === 'mysql' ? MYSQL_MAX_IDENTIFIER_CHARS : SQLITE_MAX_IDENTIFIER_CHARS;
  return [...name].slice(0, max).join('');
}

/** `<table>_<cols>_idx`, or `_key` for a unique index, fitted to the name limit. */
export function suggestIndexName(dialect: Dialect, table: string, columns: readonly string[], unique: boolean): string {
  const base = [table, ...columns].join('_').replace(/[^\p{L}\p{N}_]+/gu, '_');
  const suffix = unique ? '_key' : '_idx';
  // Keep the suffix: shorten the base so base + suffix fits.
  let trimmed = base;
  while (trimmed && fitName(dialect, `${trimmed}${suffix}`) !== `${trimmed}${suffix}`) {
    trimmed = [...trimmed].slice(0, -1).join('');
  }
  return `${trimmed}${suffix}`;
}
