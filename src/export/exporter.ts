import * as vscode from 'vscode';
import type { ExportFormat } from '../shared/protocol';
import type { QueryResult } from '../shared/types';
import { toCsv, toJson } from './format';

/** Asks where to save, then writes the result as CSV or JSON. */
export async function exportResult(result: QueryResult, format: ExportFormat, baseName: string): Promise<void> {
  if (result.columns.length === 0) {
    void vscode.window.showWarningMessage('This result has no rows to export.');
    return;
  }
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const safeName = baseName.replace(/[^\w.-]+/g, '_') || 'result';
  const fileName = `${safeName}.${format}`;
  const target = await vscode.window.showSaveDialog({
    defaultUri: folder ? vscode.Uri.joinPath(folder, fileName) : undefined,
    filters: format === 'csv' ? { CSV: ['csv'] } : { JSON: ['json'] },
    saveLabel: `Export ${format.toUpperCase()}`,
  });
  if (!target) {
    return;
  }
  const text = format === 'csv' ? toCsv(result) : toJson(result);
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  const note = result.truncated ? ' (result was truncated; increase dataStudio.maxQueryRows for more)' : '';
  const choice = await vscode.window.showInformationMessage(
    `Exported ${result.rows.length} rows to ${vscode.workspace.asRelativePath(target)}${note}.`,
    'Open File',
  );
  if (choice === 'Open File') {
    await vscode.window.showTextDocument(target);
  }
}
