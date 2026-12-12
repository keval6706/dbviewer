/** SQL that exposes a Parquet, CSV or JSON file as a view. Pure, unit-tested. */
import { basename } from 'node:path';
import type { DataFileFormat } from '../../shared/duckdbFiles';
import { quoteIdent } from '../../sql/dialect';

const READERS: Readonly<Record<DataFileFormat, (path: string) => string>> = {
  parquet: (path) => `read_parquet(${path})`,
  csv: (path) => `read_csv(${path})`,
  tsv: (path) => `read_csv(${path}, delim = '\\t')`,
  json: (path) => `read_json(${path})`,
  ndjson: (path) => `read_json(${path}, format = 'newline_delimited')`,
};

const FALLBACK_NAME = 'data';

/** A SQL string literal. NUL cannot appear in a path or in SQL text. */
export function duckDbLiteral(text: string): string {
  if (text.includes('\0')) {
    throw new Error('The file path contains a NUL character');
  }
  return `'${text.replaceAll("'", "''")}'`;
}

/** The path as a literal that matches only that file: `*`, `?` and `[` would otherwise be wildcards. */
export function duckDbPathLiteral(path: string): string {
  return duckDbLiteral(path.replace(/[*?[]/g, (c) => `[${c}]`));
}

/**
 * A view name from a file name: the name without its extension, with anything but letters, digits
 * and `_` turned into `_`. A number is added while the name is already `taken` (ignoring case).
 */
export function viewNameFor(path: string, taken: readonly string[] = []): string {
  // Both separators, so a Windows path gives the same name in tests on any system.
  const file = basename(path.replaceAll('\\', '/')).replace(/\.[^.]*$/, '').normalize('NFC');
  const cleaned = file.replace(/[^\p{L}\p{M}\p{N}_]+/gu, '_').replace(/^_+|_+$/g, '');
  const name = cleaned === '' ? FALLBACK_NAME : /^\p{N}/u.test(cleaned) ? `_${cleaned}` : cleaned;
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
    candidate = `${name}_${n}`;
  }
  return candidate;
}

export function createViewSql(name: string, path: string, format: DataFileFormat): string {
  return `CREATE VIEW ${quoteIdent('duckdb', name)} AS SELECT * FROM ${READERS[format](duckDbPathLiteral(path))}`;
}
