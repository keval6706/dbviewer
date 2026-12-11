/** Keyword sets the SQL context parser uses to tell names from syntax. Lower case. */

/** Words that are never a table alias written without AS. */
export const NOT_ALIAS: ReadonlySet<string> = new Set([
  'where', 'on', 'join', 'inner', 'left', 'right', 'full', 'outer', 'cross', 'natural', 'straight_join', 'group',
  'order', 'limit', 'offset', 'fetch', 'having', 'window', 'qualify', 'union', 'intersect', 'except', 'minus',
  'returning', 'set', 'values', 'using', 'as', 'lateral', 'select', 'from', 'into', 'for', 'with', 'partition',
  'tablesample', 'use', 'force', 'ignore', 'when', 'then', 'else', 'end', 'and', 'or', 'not', 'is', 'in', 'default',
  'do', 'conflict', 'on', 'nowait', 'skip', 'of', 'lock', 'share', 'update', 'delete', 'insert', 'replace', 'merge',
  'matched', 'by', 'top', 'only', 'indexed', 'apply',
]);

/** Keywords that end a FROM list (or the target list of UPDATE). */
export const ENDS_FROM: ReadonlySet<string> = new Set([
  'where', 'group', 'order', 'having', 'limit', 'offset', 'fetch', 'union', 'intersect', 'except', 'minus', 'window',
  'qualify', 'returning', 'set', 'values', 'for', 'select', 'into', 'lock',
]);

/** Words that may sit between FROM/JOIN and the table name. */
export const TABLE_PREFIX: ReadonlySet<string> = new Set(['lateral', 'only']);

/** First words of a parenthesised group that make it a query (with its own FROM list). */
export const QUERY_START: ReadonlySet<string> = new Set(['select', 'with', 'values', 'table']);

/** Words before INTO that make it a table target (not SELECT … INTO variables). */
export const INTO_AFTER: ReadonlySet<string> = new Set(['insert', 'replace', 'ignore', 'merge']);

/** Words before UPDATE that mean it is not an UPDATE statement (FOR UPDATE, DO UPDATE, KEY UPDATE). */
export const NOT_UPDATE_AFTER: ReadonlySet<string> = new Set(['for', 'do', 'key', 'no']);

/** Words that may precede `*` in a select list. */
export const BEFORE_STAR: ReadonlySet<string> = new Set(['select', 'distinct', 'all']);
