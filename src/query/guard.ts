import * as vscode from 'vscode';
import type { ConnectionConfig } from '../connections/model';
import { findMissingWhere, isReadOnlyStatement, isSchemaChange } from '../sql/statementSafety';

export type GuardResult = { readonly run: true } | { readonly run: false; readonly error: string | null };

function shorten(sql: string): string {
  const oneLine = sql.replace(/\s+/g, ' ').trim();
  return oneLine.length > 90 ? `${oneLine.slice(0, 87)}…` : oneLine;
}

/**
 * Checks statements before they run:
 * - read-only connections refuse anything that may write;
 * - UPDATE/DELETE without WHERE asks first;
 * - on production, any write asks first.
 * `error` is shown in the results tab; null means the user chose not to run.
 */
export async function guardStatements(config: ConnectionConfig, statements: readonly string[]): Promise<GuardResult> {
  const mysql = config.dialect === 'mysql';
  const writes = statements.filter((s) => !isReadOnlyStatement(s, mysql));

  if (config.readOnly && writes.length) {
    return {
      run: false,
      error:
        `"${config.name}" is a read-only connection, so nothing was run. ` +
        `${writes.length === 1 ? 'This statement' : `These ${writes.length} statements`} could change data:\n\n` +
        writes.map((s) => `• ${shorten(s)}`).join('\n') +
        '\n\nTurn off "Read-only" in the connection settings to run it.',
    };
  }

  const reasons: string[] = [];
  for (const sql of statements) {
    const missing = findMissingWhere(sql, mysql);
    if (missing) {
      reasons.push(`${missing.kind} on ${missing.table} has no WHERE clause, so it affects every row.`);
    }
  }
  const production = config.environment === 'production';
  if (production && writes.length) {
    const schema = writes.filter((s) => isSchemaChange(s, mysql)).length;
    reasons.push(
      `${writes.length} statement(s) will change data on the PRODUCTION connection "${config.name}"` +
        (schema ? `, including ${schema} DROP/TRUNCATE/ALTER.` : '.'),
    );
  }
  if (!reasons.length) {
    return { run: true };
  }

  const answer = await vscode.window.showWarningMessage(
    production ? `Run on PRODUCTION (${config.name})?` : 'Run these statements?',
    { modal: true, detail: `${reasons.join('\n\n')}\n\n${writes.slice(0, 5).map((s) => `• ${shorten(s)}`).join('\n')}${writes.length > 5 ? `\n… and ${writes.length - 5} more` : ''}` },
    'Run Anyway',
  );
  return answer === 'Run Anyway' ? { run: true } : { run: false, error: null };
}
