/**
 * Which DuckDB statements can only read. Works on text whose comments and strings are blanked out
 * (see statementSafety.ts). Only what is listed here counts as a read: COPY, EXPORT, IMPORT,
 * ATTACH, DETACH, INSTALL, LOAD, CALL, CHECKPOINT, VACUUM, ANALYZE, PREPARE, EXECUTE, USE of other
 * settings and anything unknown count as writes.
 */

const QUERY_WORDS = new Set(['select', 'with', 'values', 'table', 'from', 'pivot', 'unpivot', 'summarize', 'show', 'describe', 'desc']);
const SESSION_WORDS = new Set(['begin', 'start', 'commit', 'rollback', 'end', 'abort', 'use']);

/** A writing statement inside parentheses (a CTE body), after the CTE list, or after DESCRIBE and the like. */
const EMBEDDED_WRITE =
  /(?:(?:^|[();])\s*(?:insert|update|delete|merge|copy)|^\s*(?:describe|desc|summarize|show)\s+(?:insert|update|delete|merge|copy|export|import|create|attach))\b(?!\s*\()/i;
/**
 * Functions that change sequences, settings, logs or files, or run SQL given as data. An integration
 * test compares this with DuckDB's own catalog, so an upgrade that adds functions needs a review.
 */
export const DUCKDB_WRITE_FUNCTIONS: readonly string[] = [
  'nextval', 'setval', 'write_log', 'checkpoint', 'force_checkpoint', 'enable_logging', 'disable_logging', 'truncate_duckdb_logs',
  'enable_profiling', 'disable_profiling', 'json_execute_serialized_sql', 'create_external_resource', 'deregister_external_resource',
  'destroy_external_resource', 'register_external_resource', 'register_external_resource_type', 'add_grammar_extension',
  'remove_grammar_extension',
];
const WRITE_FUNCTIONS = new RegExp(`\\b(?:${DUCKDB_WRITE_FUNCTIONS.join('|')})\\s*\\(`, 'i');
const QUOTED_WRITE_FUNCTION = new RegExp(`"(?:${DUCKDB_WRITE_FUNCTIONS.join('|')})"`, 'i');

/**
 * True when one of those functions is named in double quotes. Blanked text no longer shows quoted
 * names, so this looks at the original SQL; a table or text with exactly that name is refused too.
 */
export function namesQuotedWriteFunction(sql: string): boolean {
  return QUOTED_WRITE_FUNCTION.test(sql);
}

/** Pragmas that only report. All others may change settings or run statements. */
const READ_PRAGMAS = new Set([
  'table_info', 'show', 'show_tables', 'show_tables_expanded', 'show_databases', 'database_list', 'database_size',
  'storage_info', 'metadata_info', 'functions', 'collations', 'version', 'platform', 'user_agent', 'extension_versions',
]);
/** Session settings that affect only how this session reads names and times. */
const HARMLESS_SETTING = /^\s*(?:set|reset)\s+(?:(?:session|local)\s+)?(?:variable\s+\w+|search_path|schema|timezone|time\s+zone|calendar)\b/i;

function firstWord(blanked: string): string {
  return /^[\s(]*([a-z_]+)/i.exec(blanked)?.[1]?.toLowerCase() ?? '';
}

function isReadQuery(blanked: string): boolean {
  return !EMBEDDED_WRITE.test(blanked) && !WRITE_FUNCTIONS.test(blanked);
}

/** EXPLAIN only plans; EXPLAIN ANALYZE, in either spelling, also runs the statement. */
function isReadExplain(blanked: string): boolean {
  const match = /^\s*explain\b\s*(?:\(([^()]*)\)|(analy[sz]e)\b)?/i.exec(blanked);
  if (!match) return false;
  const analyzed = match[2] !== undefined || /\banaly[sz]e\b/i.test(match[1] ?? '');
  return !analyzed || isReadOnlyDuckDb(blanked.slice(match[0].length));
}

/** True when one statement (comments and strings blanked) can only read. */
export function isReadOnlyDuckDb(blanked: string): boolean {
  const first = firstWord(blanked);
  if (first === '') return blanked.trim() === '';
  if (QUERY_WORDS.has(first)) return isReadQuery(blanked);
  if (first === 'explain') return isReadExplain(blanked);
  if (first === 'set' || first === 'reset') return HARMLESS_SETTING.test(blanked) && isReadQuery(blanked);
  if (first === 'pragma') {
    const pragma = /^\s*pragma\s+(\w+)\s*(=?)/i.exec(blanked);
    return pragma !== null && pragma[2] === '' && READ_PRAGMAS.has(pragma[1].toLowerCase());
  }
  return SESSION_WORDS.has(first) && !/\bread\s+write\b/i.test(blanked);
}
