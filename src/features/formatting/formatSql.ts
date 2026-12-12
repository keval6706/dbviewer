/**
 * SQL formatting with sql-formatter. Pure (no vscode import) so it can be unit tested.
 */
import { format, type FormatOptionsWithLanguage, type ParamTypes, type SqlLanguage } from 'sql-formatter';
import { assertNever } from '../../shared/dialects';
import type { Dialect } from '../../shared/types';

export type KeywordCase = 'upper' | 'lower' | 'preserve';

export interface FormatSettings {
  readonly keywordCase: KeywordCase;
  readonly indent: number;
}

export const DEFAULT_FORMAT_SETTINGS: FormatSettings = { keywordCase: 'upper', indent: 2 };

const MAX_INDENT = 8;

/** The sql-formatter language for a connection dialect; plain "sql" when the file has no connection. */
export function formatterLanguage(dialect: Dialect | undefined): SqlLanguage {
  switch (dialect) {
    case 'postgres':
      return 'postgresql';
    case 'mysql':
      return 'mysql';
    case 'sqlite':
      return 'sqlite';
    case 'duckdb':
      return 'duckdb';
    case undefined:
      return 'sql';
    default:
      return assertNever(dialect);
  }
}

/** Keeps `:name` query parameters as single tokens, next to each dialect's own placeholders. */
function paramTypes(language: SqlLanguage): ParamTypes | undefined {
  switch (language) {
    case 'postgresql':
      return { numbered: ['$'], named: [':'] };
    case 'mysql':
    case 'sql':
      return { positional: true, named: [':'] };
    default:
      // SQLite already accepts ?, ?NNN, :name, @name and $name.
      return undefined;
  }
}

/** Reads settings defensively: anything unexpected falls back to the default. */
export function normalizeSettings(raw: { keywordCase?: unknown; indent?: unknown }): FormatSettings {
  const keywordCase =
    raw.keywordCase === 'upper' || raw.keywordCase === 'lower' || raw.keywordCase === 'preserve'
      ? raw.keywordCase
      : DEFAULT_FORMAT_SETTINGS.keywordCase;
  const indent =
    typeof raw.indent === 'number' && Number.isInteger(raw.indent) && raw.indent >= 1 && raw.indent <= MAX_INDENT
      ? raw.indent
      : DEFAULT_FORMAT_SETTINGS.indent;
  return { keywordCase, indent };
}

export type FormatOutcome = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string };

/** Formats SQL text. Never throws: a parse failure comes back as an error so callers leave the text alone. */
export function formatSqlText(text: string, dialect: Dialect | undefined, settings: FormatSettings): FormatOutcome {
  if (text.trim() === '') {
    return { ok: true, text };
  }
  const language = formatterLanguage(dialect);
  const types = paramTypes(language);
  const options: FormatOptionsWithLanguage = {
    language,
    keywordCase: settings.keywordCase,
    tabWidth: settings.indent,
    ...(types ? { paramTypes: types } : {}),
  };
  try {
    return { ok: true, text: format(text, options) };
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    return { ok: false, error: message };
  }
}

/**
 * Formats a selected part of a file: the result keeps the selection's leading and trailing
 * whitespace, and later lines are indented like the selection's first line.
 */
export function formatSqlRange(
  text: string,
  baseIndent: string,
  dialect: Dialect | undefined,
  settings: FormatSettings,
): FormatOutcome {
  const leading = /^\s*/.exec(text)?.[0] ?? '';
  const trailing = /\s*$/.exec(text.slice(leading.length))?.[0] ?? '';
  const core = text.slice(leading.length, text.length - trailing.length);
  const outcome = formatSqlText(core, dialect, settings);
  if (!outcome.ok) {
    return outcome;
  }
  const indented = outcome.text
    .split('\n')
    .map((line, index) => (index === 0 || line === '' ? line : baseIndent + line))
    .join('\n');
  return { ok: true, text: leading + indented + trailing };
}
