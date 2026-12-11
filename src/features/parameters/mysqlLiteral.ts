/**
 * Writes a value as a MySQL literal, escaping strings the same way the mysql2 driver does when it
 * fills in `?` placeholders on the client side.
 */
import type { CellValue } from '../../shared/types';

const ESCAPES: Readonly<Record<string, string>> = {
  '\0': '\\0',
  '\b': '\\b',
  '\t': '\\t',
  '\n': '\\n',
  '\r': '\\r',
  '\x1a': '\\Z',
  '"': '\\"',
  "'": "\\'",
  '\\': '\\\\',
};

export function mysqlLiteral(value: CellValue): string {
  if (value === null) {
    return 'NULL';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`${value} cannot be written as a MySQL value.`);
    }
    return String(value);
  }
  return `'${value.replace(/[\0\b\t\n\r\x1a"'\\]/g, (ch) => ESCAPES[ch])}'`;
}
