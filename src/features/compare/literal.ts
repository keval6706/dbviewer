/**
 * SQL literals for the generated sync script. The script is text the user reviews and runs,
 * so values cannot be parameters; every value is rendered so it cannot break out of its literal.
 */
import { DIALECT_NAME } from '../../shared/dialects';
import type { CellValue, Dialect } from '../../shared/types';
import { canonicalDecimal, type ValueKind } from './values';

const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function quoted(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * MySQL treats backslashes in strings as escapes unless NO_BACKSLASH_ESCAPES is set, and we cannot
 * know the target's sql_mode. Writing backslashes and NULs as CHAR() calls reads the same either way,
 * and keeps the statement splitter (which follows MySQL escape rules) in step.
 */
function mysqlString(text: string): string {
  if (!/[\\\0]/.test(text)) return quoted(text);
  const parts: string[] = [];
  let run = '';
  for (const ch of text) {
    if (ch === '\\' || ch === '\0') {
      if (run) parts.push(quoted(run));
      run = '';
      parts.push(`CHAR(${ch.charCodeAt(0)} USING utf8mb4)`);
    } else {
      run += ch;
    }
  }
  if (run) parts.push(quoted(run));
  return parts.length === 1 ? parts[0] : `CONCAT(${parts.join(', ')})`;
}

function stringLiteral(dialect: Dialect, text: string): string {
  if (dialect === 'mysql') return mysqlString(text);
  if (text.includes('\0')) {
    throw new Error(`${DIALECT_NAME[dialect]} text cannot hold NUL characters; a value contains one`);
  }
  return quoted(text);
}

function numberLiteral(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`Cannot write ${value} as a SQL number`);
  return String(value);
}

/**
 * Renders a value for a column of the given kind. Numbers in numeric columns are written bare
 * (only when they really are numbers); everything else is a quoted string the database converts.
 */
export function sqlLiteral(dialect: Dialect, value: CellValue, kind: ValueKind): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') {
    if (dialect === 'sqlite') return value ? '1' : '0';
    return value ? 'TRUE' : 'FALSE';
  }
  if (typeof value === 'number') return kind === 'text' || kind === 'temporal' ? stringLiteral(dialect, numberLiteral(value)) : numberLiteral(value);
  if (kind === 'numeric' && PLAIN_NUMBER.test(value) && canonicalDecimal(value) !== null) {
    return value.trim();
  }
  return stringLiteral(dialect, value);
}
