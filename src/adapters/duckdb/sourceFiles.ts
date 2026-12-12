/** Finds the files a query would read, so an export never replaces one of them. */
import { dirname, resolve } from 'node:path';
import type { CellValue } from '../../shared/types';
import type { CatalogQuery } from './catalog';
import { duckDbLiteral } from './dataFile';
import { fileKeyIfExists } from './fileKeys';

/** Longer texts are data, not paths. */
const MAX_PATH_LENGTH = 4096;

/**
 * Every text in `sql` that could be a quoted string or name. Reading starts at each quote mark, so a
 * quote inside a comment cannot hide a path; the extra finds are harmless. Pure, unit-tested.
 */
export function quotedTexts(sql: string): string[] {
  const found = [...sql.matchAll(/['"]/g)].flatMap(({ 0: quote, index }) => {
    const pattern = quote === "'" ? /'((?:[^']|'')*)'/y : /"((?:[^"]|"")*)"/y;
    pattern.lastIndex = index;
    const text = pattern.exec(sql.slice(0, index + MAX_PATH_LENGTH))?.[1];
    return text ? [text.replaceAll(quote + quote, quote)] : [];
  });
  const dollar = [...sql.matchAll(/(\$\w*\$)([^]*?)\1/g)].map((m) => m[2]);
  return [...new Set([...found, ...dollar])].filter((text) => text !== '' && text.length < MAX_PATH_LENGTH && !/[\0\n]/.test(text));
}

const isPattern = (text: string): boolean => /[*?[]/.test(text);

async function matchingFiles(query: CatalogQuery, pattern: string): Promise<string[]> {
  // Patterns for extensions that are not loaded (s3://…) fail; they are no local files.
  const rows = await query(`SELECT file FROM glob(${duckDbLiteral(pattern)})`).catch(() => []);
  return rows.map(([file]) => String(file));
}

/** SQL of views and macros, which can name files a query never mentions; and attached databases. */
async function catalogTexts(query: CatalogQuery): Promise<{ readonly sql: readonly string[]; readonly paths: readonly string[] }> {
  const definitions = await query(
    `SELECT sql FROM duckdb_views() WHERE NOT internal UNION ALL SELECT macro_definition FROM duckdb_functions() WHERE NOT internal AND macro_definition IS NOT NULL`,
  );
  const databases = await query('SELECT path FROM duckdb_databases() WHERE path IS NOT NULL');
  return { sql: definitions.map(([sql]) => String(sql)), paths: databases.map(([path]) => String(path)) };
}

/** True when `target` is the opened file, an attached database, or a file that the query names. */
export async function readsFile(
  query: CatalogQuery,
  openedFile: string,
  sql: string,
  params: readonly CellValue[],
  target: string,
): Promise<boolean> {
  const targetKey = await fileKeyIfExists(target);
  // A file that does not exist yet cannot be read by the query.
  if (targetKey === undefined) return false;
  const catalog = await catalogTexts(query);
  const texts = [
    ...[sql, ...catalog.sql].flatMap(quotedTexts),
    ...params.filter((p): p is string => typeof p === 'string' && p !== '' && p.length < MAX_PATH_LENGTH && !p.includes('\0')),
  ];
  const named = [...new Set(texts)];
  const folder = dirname(openedFile);
  const files = [openedFile, ...catalog.paths, ...named.flatMap((text) => [resolve(text), resolve(folder, text)])];
  for (const file of new Set(files)) {
    if ((await fileKeyIfExists(file)) === targetKey) return true;
  }
  for (const pattern of named.filter(isPattern)) {
    for (const file of await matchingFiles(query, pattern)) {
      const keys = [await fileKeyIfExists(resolve(file)), await fileKeyIfExists(resolve(folder, file))];
      if (keys.includes(targetKey)) return true;
    }
  }
  return false;
}
