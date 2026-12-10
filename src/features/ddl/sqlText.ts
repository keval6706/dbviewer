/** Small text helpers shared by the DDL builders. Pure, unit-tested. */
import { quoteIdent } from '../../sql/dialect';
import type { Dialect } from '../../shared/types';

/** Ends a statement with exactly one semicolon. */
export function terminate(sql: string): string {
  const trimmed = sql.trim().replace(/;+\s*$/, '').trimEnd();
  return `${trimmed};`;
}

/** A SQL string literal; backslashes are doubled for MySQL, whose default mode treats them as escapes. */
export function sqlLiteral(dialect: Dialect, value: string): string {
  const escaped = value.replaceAll("'", "''");
  return `'${dialect === 'mysql' ? escaped.replaceAll('\\', '\\\\') : escaped}'`;
}

/** `schema.name`, quoted; SQLite's "main" schema is left out as elsewhere in Data Studio. */
export function qualify(dialect: Dialect, schema: string, name: string): string {
  if (dialect === 'sqlite' && schema === 'main') {
    return quoteIdent(dialect, name);
  }
  return `${quoteIdent(dialect, schema)}.${quoteIdent(dialect, name)}`;
}

/** Joins statements with a blank line between them, skipping empty ones. */
export function joinStatements(statements: readonly string[]): string {
  return `${statements.filter((s) => s.trim()).map(terminate).join('\n\n')}\n`;
}

/** Comment lines (`-- …`) for a header that explains a generated script. */
export function commentBlock(lines: readonly string[]): string {
  return lines.map((line) => `-- ${line}`.trimEnd()).join('\n');
}

/** "(a integer, b text)" -> "a integer, b text", as pg_get_function_identity_arguments prints it. */
export function identityArguments(signature: string | undefined): string | undefined {
  if (signature === undefined) {
    return undefined;
  }
  const trimmed = signature.trim();
  return trimmed.startsWith('(') && trimmed.endsWith(')') ? trimmed.slice(1, -1).trim() : trimmed;
}
