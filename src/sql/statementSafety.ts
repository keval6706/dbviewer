/**
 * Classifies SQL statements before they run, for read-only connections, missing-WHERE warnings
 * and production confirmations. Works on text with comments and string literals blanked out,
 * so keywords inside them are ignored.
 */

/** Replaces comments, string literals and quoted identifiers with spaces, keeping offsets. */
export function blankCommentsAndStrings(sql: string, mysqlSyntax = false): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if ((ch === '-' && next === '-') || (mysqlSyntax && ch === '#')) {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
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
    } else if (ch === '$') {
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

const READ_FIRST_WORDS = new Set(['select', 'show', 'describe', 'desc', 'values', 'table', 'explain']);
const WRITE_WORDS = /\b(insert|update|delete|merge|upsert|replace|truncate|drop|alter|create|grant|revoke|copy|call|do|lock|vacuum|reindex|cluster|refresh|comment|set|reset|load|import|attach|detach)\b/i;

function words(blanked: string): string[] {
  return blanked.toLowerCase().match(/[a-z_]+/g) ?? [];
}

/**
 * True when the statement can only read. Anything unrecognised counts as a write, so
 * a read-only connection errs on the side of refusing.
 */
export function isReadOnlyStatement(sql: string, mysqlSyntax = false): boolean {
  const blanked = blankCommentsAndStrings(sql, mysqlSyntax);
  const all = words(blanked);
  const first = all[0];
  if (!first) return true;
  if (first === 'pragma') {
    // "PRAGMA foreign_keys" reads; "PRAGMA foreign_keys = OFF" writes.
    return !/=|\(/.test(blanked);
  }
  if (first === 'with' || first === 'explain' || first === 'select') {
    // A CTE or EXPLAIN ANALYZE can wrap a write; SELECT ... INTO creates a table.
    return !WRITE_WORDS.test(blanked) && !/\binto\b/i.test(blanked);
  }
  return READ_FIRST_WORDS.has(first);
}

export interface MissingWhere {
  readonly kind: 'UPDATE' | 'DELETE';
  readonly table: string;
}

/** Finds UPDATE or DELETE statements without a WHERE clause, which change every row. */
export function findMissingWhere(sql: string, mysqlSyntax = false): MissingWhere | null {
  const blanked = blankCommentsAndStrings(sql, mysqlSyntax);
  // Skip a leading WITH … so "WITH x AS (…) DELETE FROM t" is still checked.
  const match = /^\s*(?:with\b[\s\S]*?\)\s*)?(update|delete\s+from|delete)\b/i.exec(blanked);
  if (!match) return null;
  const afterKeyword = match.index + match[0].length;
  if (/\bwhere\b/i.test(blanked.slice(afterKeyword))) return null;
  // The table name comes from the original text, since quoted names are blanked above.
  const part = '(?:"[^"]*"|`[^`]*`|[^\\s(,;."`]+)';
  const table = new RegExp(`^\\s+(?:only\\s+)?(${part}(?:\\.${part})*)`, 'i').exec(sql.slice(afterKeyword))?.[1] ?? '?';
  return { kind: match[1].toLowerCase().startsWith('update') ? 'UPDATE' : 'DELETE', table };
}

/** DROP, TRUNCATE and ALTER: worth a warning on production even with a WHERE nowhere in sight. */
export function isSchemaChange(sql: string, mysqlSyntax = false): boolean {
  const first = words(blankCommentsAndStrings(sql, mysqlSyntax))[0];
  return first === 'drop' || first === 'truncate' || first === 'alter';
}
