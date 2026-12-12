/** Which files a DuckDB connection can open. Dependency-free, so the webview form can use it too. */

/** Files read through a view; they are never written by opening them. */
export type DataFileFormat = 'parquet' | 'csv' | 'tsv' | 'json' | 'ndjson';

const DATA_FILES: Readonly<Record<string, DataFileFormat>> = {
  parquet: 'parquet',
  csv: 'csv',
  tsv: 'tsv',
  json: 'json',
  jsonl: 'ndjson',
  ndjson: 'ndjson',
};

export const DUCKDB_DATABASE_EXTENSIONS: readonly string[] = ['duckdb', 'ddb', 'db'];
export const DUCKDB_DATA_EXTENSIONS: readonly string[] = Object.keys(DATA_FILES);

function extensionOf(path: string): string {
  return /\.([^.\\/]+)$/.exec(path.trim())?.[1]?.toLowerCase() ?? '';
}

/** The format of a data file, or undefined for anything that is not one (such as a database file). */
export function dataFileFormat(path: string): DataFileFormat | undefined {
  const extension = extensionOf(path);
  return Object.hasOwn(DATA_FILES, extension) ? DATA_FILES[extension] : undefined;
}

export function isDuckDbDatabasePath(path: string): boolean {
  return DUCKDB_DATABASE_EXTENSIONS.includes(extensionOf(path));
}

/** Problem with the kind of file, or null when DuckDB connections support it. */
export function duckDbFileIssue(path: string): string | null {
  if (dataFileFormat(path) || isDuckDbDatabasePath(path)) return null;
  const all = [...DUCKDB_DATABASE_EXTENSIONS, ...DUCKDB_DATA_EXTENSIONS].map((e) => `.${e}`);
  return `Choose a DuckDB database or a data file (${all.join(', ')})`;
}
