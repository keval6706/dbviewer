/**
 * Classifies SQL statements before they run, for read-only connections, missing-WHERE warnings
 * and production confirmations. Works on text with comments and string literals blanked out,
 * so keywords inside them are ignored.
 */
import type { Dialect } from '../shared/types';
import { isReadOnlyDuckDb, namesQuotedWriteFunction } from './duckdbSafety';
import { splitStatements } from './splitStatements';

/** A dialect, or just whether the text uses MySQL's lexical rules. */
export type SqlSyntax = Dialect | boolean;

function usesMysqlSyntax(syntax: SqlSyntax): boolean {
  return syntax === true || syntax === 'mysql';
}

/**
 * Replaces comments, string literals and quoted identifiers with spaces, keeping offsets.
 *
 * With `mysqlSyntax`, MySQL executable comments (`/*! ... *\/`, `/*!50000 ... *\/`) are not
 * blanked: MySQL runs their contents, so only the `/*!NNNNN` marker and the closing `*\/` are
 * blanked and the body is scanned like normal SQL. Optimizer hints (`/*+ ... *\/`) cannot hold
 * statements and stay blanked like any other comment.
 */
export function blankCommentsAndStrings(sql: string, mysqlSyntax = false): string {
  let out = '';
  let i = 0;
  let inExecutableComment = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inExecutableComment && ch === '*' && next === '/') {
      out += '  ';
      i += 2;
      inExecutableComment = false;
    } else if ((ch === '-' && next === '-') || (mysqlSyntax && ch === '#')) {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (mysqlSyntax && !inExecutableComment && ch === '/' && next === '*' && sql[i + 2] === '!') {
      const marker = /^\/\*!\d*/.exec(sql.slice(i))?.[0] ?? '/*!';
      out += ' '.repeat(marker.length);
      i += marker.length;
      inExecutableComment = true;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (mysqlSyntax && sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      const stop = Math.min(j + 1, sql.length);
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (ch === '$' && !mysqlSyntax) {
      // PostgreSQL dollar quoting: $$...$$ or $tag$...$tag$
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        out += ' '.repeat(stop - i);
        i = stop;
      } else {
        out += ch;
        i += 1;
      }
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/** Statements that only read. */
const READ_FIRST_WORDS = new Set(['show', 'describe', 'desc']);
/** Statements that may wrap a write, so their body is inspected. */
const QUERY_FIRST_WORDS = new Set(['select', 'with', 'values', 'table']);
/**
 * Session and transaction control. These do not change data by themselves (COMMIT only makes
 * permanent what earlier statements, which were checked, already did).
 */
const SESSION_FIRST_WORDS = new Set(['begin', 'start', 'commit', 'rollback', 'end', 'abort', 'savepoint', 'release', 'use']);

/**
 * Data-modifying keywords in statement position: a data-modifying CTE body after "(", or the main
 * statement after the CTE list's closing ")". Not followed by "(" so the MySQL INSERT() string
 * function does not count. Words elsewhere (column names, REPLACE(), FOR UPDATE) are ignored.
 */
const EMBEDDED_WRITE = /(?:^|[();])\s*(?:insert|update|delete|merge)\b(?!\s*\()/i;
/** Functions that change settings, data or files, or run SQL elsewhere, from inside a SELECT. */
const WRITE_FUNCTIONS = /\b(?:set_config|dblink_exec|lo_import|lo_export|lo_unlink|lo_from_bytea|lo_put|setval|nextval|pg_reload_conf|pg_terminate_backend|pg_cancel_backend|pg_rotate_logfile|pg_promote|pg_switch_wal|pg_create_restore_point|pg_file_write|pg_file_rename|pg_file_unlink|pg_drop_replication_slot|pg_create_physical_replication_slot|pg_create_logical_replication_slot)\s*\(/i;
/** SELECT ... INTO <table> (PostgreSQL) and INTO OUTFILE/DUMPFILE (MySQL); INTO @var only sets a variable. */
const SELECT_INTO = /\binto\b(?!\s*@)/i;
/** SET/RESET forms that can lift read-only mode, switch privileges or change server-wide settings. */
const SETTING_WRITE = /\b(?:read_only|transaction_read_only|default_transaction_read_only|tx_read_only|super_read_only|innodb_read_only|global|persist|persist_only|password|role|authorization|all)\b|\bread\s+write\b|\bsession\s+characteristics\b|@@global\b/i;
/** SQLite pragmas that only report, whether called as `PRAGMA name` or `PRAGMA name(arg)`. */
const READ_PRAGMAS = new Set([
  'table_info', 'table_xinfo', 'index_list', 'index_info', 'index_xinfo', 'foreign_key_list',
  'database_list', 'table_list', 'compile_options', 'integrity_check', 'quick_check',
  'foreign_key_check', 'collation_list', 'function_list', 'module_list', 'pragma_list',
  'page_count', 'freelist_count', 'data_version',
]);
/** Pragmas that act even without an argument. */
const ACTION_PRAGMAS = new Set(['optimize', 'shrink_memory', 'wal_checkpoint', 'incremental_vacuum']);
/** EXPLAIN option words that may precede the explained statement. */
const EXPLAIN_OPTIONS = new Set(['analyze', 'analyse', 'verbose', 'extended', 'partitions', 'format', 'json', 'text', 'tree', 'traditional', 'xml', 'yaml', 'query', 'plan']);

function words(blanked: string): string[] {
  return blanked.toLowerCase().match(/[a-z_]+/g) ?? [];
}

/** `PRAGMA x = y` and `PRAGMA x(y)` set values, except for the reporting pragmas, which take an argument. */
function isReadOnlyPragma(blanked: string): boolean {
  const match = /^\s*pragma\s+(?:[a-z_]\w*\s*\.\s*)?([a-z_]\w*)\s*(=|\()?/i.exec(blanked);
  if (!match) return false;
  const name = match[1].toLowerCase();
  if (match[2] === '=') return false;
  if (READ_PRAGMAS.has(name)) return true;
  return !match[2] && !ACTION_PRAGMAS.has(name);
}

/**
 * EXPLAIN only plans, except EXPLAIN ANALYZE, which runs the statement: then the explained
 * statement decides.
 */
function isReadOnlyExplain(blanked: string): boolean {
  let rest = blanked.replace(/^\s*explain\b/i, '');
  let analyze = false;
  const options = /^\s*\(([^()]*)\)/.exec(rest);
  if (options) {
    analyze = /\banaly[sz]e\b/i.test(options[1]);
    rest = rest.slice(options[0].length);
  }
  for (;;) {
    const word = /^\s*([a-z_]+|=)/i.exec(rest);
    if (!word || (word[1] !== '=' && !EXPLAIN_OPTIONS.has(word[1].toLowerCase()))) break;
    if (/^analy[sz]e$/i.test(word[1])) analyze = true;
    rest = rest.slice(word[0].length);
  }
  return !analyze || isReadOnlyBlanked(rest);
}

/**
 * SET and RESET are read-only session settings (search_path, timezone, NAMES, …) unless they
 * touch read-only mode, transaction characteristics, roles, or server-wide (GLOBAL/PERSIST)
 * settings, which could let later statements write. RESET ALL counts as a write since it may
 * reset default_transaction_read_only.
 */
function isReadOnlySetting(blanked: string): boolean {
  return !SETTING_WRITE.test(blanked) && !WRITE_FUNCTIONS.test(blanked);
}

function isReadOnlyBlanked(blanked: string): boolean {
  const all = words(blanked);
  const first = all[0];
  if (!first) return true;
  if (READ_FIRST_WORDS.has(first)) return true;
  if (first === 'pragma') return isReadOnlyPragma(blanked);
  if (first === 'explain') return isReadOnlyExplain(blanked);
  if (first === 'set') return isReadOnlySetting(blanked);
  if (first === 'reset') {
    // MySQL RESET MASTER/REPLICA/PERSIST wipe server state; PostgreSQL RESET takes one parameter.
    return all.length === 2 && !['master', 'slave', 'replica', 'persist', 'binary'].includes(all[1]) && isReadOnlySetting(blanked);
  }
  if (SESSION_FIRST_WORDS.has(first)) {
    // BEGIN/START ... READ WRITE lifts read-only mode; COMMIT/ROLLBACK PREPARED finishes another transaction.
    return !/\bread\s+write\b|\bprepared\b/i.test(blanked);
  }
  if (QUERY_FIRST_WORDS.has(first)) {
    // FOR UPDATE / FOR SHARE only lock rows; they do not change data, so they count as reads.
    return !EMBEDDED_WRITE.test(blanked) && !WRITE_FUNCTIONS.test(blanked) && !SELECT_INTO.test(blanked);
  }
  return false;
}

/**
 * True when the statement can only read. Anything unrecognised counts as a write, so
 * a read-only connection errs on the side of refusing. Text holding several statements
 * reads only if every one of them does.
 */
export function isReadOnlyStatement(sql: string, syntax: SqlSyntax = false): boolean {
  const mysqlSyntax = usesMysqlSyntax(syntax);
  const isRead = syntax === 'duckdb' ? isReadOnlyDuckDb : isReadOnlyBlanked;
  if (syntax === 'duckdb' && namesQuotedWriteFunction(sql)) return false;
  // Split like Run does (DELIMITER lines, routine bodies), then also at every semicolon left after
  // blanking: MySQL executes the body of `/*! … */` comments, which may hold more statements.
  return splitStatements(sql, mysqlSyntax).every((span) =>
    blankCommentsAndStrings(span.text, mysqlSyntax).split(';').every(isRead),
  );
}

export interface MissingWhere {
  readonly kind: 'UPDATE' | 'DELETE';
  readonly table: string;
}

/** True when a WHERE appears outside parentheses, before the statement ends. */
function hasTopLevelWhere(blanked: string, from: number): boolean {
  let depth = 0;
  const token = /\bwhere\b|[();]/gi;
  token.lastIndex = from;
  for (let m = token.exec(blanked); m; m = token.exec(blanked)) {
    if (m[0] === '(') depth += 1;
    else if (m[0] === ')') depth = Math.max(0, depth - 1);
    else if (m[0] === ';') {
      if (depth === 0) return false;
    } else if (depth === 0) return true;
  }
  return false;
}

/** Finds UPDATE or DELETE statements without a WHERE clause, which change every row. */
export function findMissingWhere(sql: string, syntax: SqlSyntax = false): MissingWhere | null {
  const mysqlSyntax = usesMysqlSyntax(syntax);
  const blanked = blankCommentsAndStrings(sql, mysqlSyntax);
  // Skip a leading WITH … so "WITH x AS (…) DELETE FROM t" is still checked.
  const match = /^\s*(?:with\b[\s\S]*?\)\s*)?(update|delete\s+from|delete)\b/i.exec(blanked);
  if (!match) return null;
  const afterKeyword = match.index + match[0].length;
  if (hasTopLevelWhere(blanked, afterKeyword)) return null;
  // The table name comes from the original text, since quoted names are blanked above.
  const part = '(?:"[^"]*"|`[^`]*`|[^\\s(,;."`]+)';
  const table = new RegExp(`^\\s+(?:only\\s+)?(${part}(?:\\.${part})*)`, 'i').exec(sql.slice(afterKeyword))?.[1] ?? '?';
  return { kind: match[1].toLowerCase().startsWith('update') ? 'UPDATE' : 'DELETE', table };
}

/** DROP, TRUNCATE and ALTER: worth a warning on production even with a WHERE nowhere in sight. */
export function isSchemaChange(sql: string, syntax: SqlSyntax = false): boolean {
  const first = words(blankCommentsAndStrings(sql, usesMysqlSyntax(syntax)))[0];
  return first === 'drop' || first === 'truncate' || first === 'alter';
}
