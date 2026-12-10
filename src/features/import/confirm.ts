import * as vscode from 'vscode';
import type { ConnectionConfig } from '../../connections/model';
import type { ImportOptions } from '../../shared/importProtocol';

/** Why the import may not run at all, or null. */
export function refusalReason(config: ConnectionConfig): string | null {
  return config.readOnly
    ? `"${config.name}" is a read-only connection, so data cannot be imported. Turn off "Read-only" in the connection settings first.`
    : null;
}

/**
 * Asks before anything destructive or on production. Returns false when the user declines.
 * Deleting existing rows always asks; production asks for every import.
 */
export async function confirmImport(config: ConnectionConfig, tableName: string, rows: number, options: ImportOptions): Promise<boolean> {
  const production = config.environment === 'production';
  if (!production && options.mode === 'insert') {
    return true;
  }
  const lines = [
    options.mode === 'replace'
      ? `Every existing row in ${tableName} will be deleted, then ${rows} row(s) will be inserted.`
      : `${rows} row(s) will be inserted into ${tableName}.`,
  ];
  if (production) lines.push(`This is the PRODUCTION connection "${config.name}".`);
  if (options.commitPerBatch) lines.push('Each batch is committed on its own, so a failure or Cancel keeps the batches already saved.');
  const action = options.mode === 'replace' ? 'Delete Rows and Import' : 'Import';
  const answer = await vscode.window.showWarningMessage(
    production ? `Import into PRODUCTION (${config.name})?` : `Replace the rows of ${tableName}?`,
    { modal: true, detail: lines.join('\n\n') },
    action,
  );
  return answer === action;
}
