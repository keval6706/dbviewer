import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { ConnectionConfig } from '../../connections/model';

/**
 * Asks before a restore. On production the user must type the target's name, so a restore into
 * the wrong place cannot happen with a reflexive click; elsewhere a modal warning is enough.
 */
export async function confirmRestore(config: ConnectionConfig, database: string, inputPath: string): Promise<boolean> {
  const target = config.dialect === 'sqlite' ? basename(config.filePath) : database;
  const what =
    config.dialect === 'sqlite'
      ? `replace the database file ${config.filePath} with ${inputPath}`
      : `run every statement in ${basename(inputPath)} against database "${database}"`;
  if (config.environment === 'production') {
    const typed = await vscode.window.showInputBox({
      title: `Restore into PRODUCTION connection "${config.name}"`,
      prompt: `This will ${what}. Existing data can be overwritten or dropped. Type "${target}" to continue.`,
      placeHolder: target,
      ignoreFocusOut: true,
      validateInput: (value) => (value === target ? null : `Type "${target}" exactly to continue.`),
    });
    return typed === target;
  }
  const detail =
    config.dialect === 'sqlite'
      ? 'Data Studio disconnects from the file first and keeps the current file next to it as a ".before-restore-…" copy.'
      : 'Existing objects and rows can be overwritten or dropped. This cannot be undone from Data Studio.';
  const choice = await vscode.window.showWarningMessage(
    `Restore "${config.name}": ${what}?`,
    { modal: true, detail },
    'Restore',
  );
  return choice === 'Restore';
}
