import * as vscode from 'vscode';
import type { ExportFormat } from '../shared/protocol';
import type { QueryResult } from '../shared/types';
import { toCsv, toJson, toXlsx } from './format';

const FILTERS: Record<ExportFormat, Record<string, string[]>> = {
  csv: { CSV: ['csv'] },
  json: { JSON: ['json'] },
  xlsx: { 'Excel workbook': ['xlsx'] },
};

async function encode(result: QueryResult, format: ExportFormat, sheetName: string): Promise<Uint8Array> {
  if (format === 'xlsx') {
    return toXlsx(result, sheetName);
  }
  return new TextEncoder().encode(format === 'csv' ? toCsv(result) : toJson(result));
}

/** Asks where to save, then writes the result as CSV, JSON or an Excel workbook. */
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
    filters: FILTERS[format],
    saveLabel: `Export ${format.toUpperCase()}`,
  });
  if (!target) {
    return;
  }
  await vscode.workspace.fs.writeFile(target, await encode(result, format, safeName));
  const note = result.truncated ? ' (result was truncated; increase dataStudio.maxQueryRows for more)' : '';
  const choice = await vscode.window.showInformationMessage(
    `Exported ${result.rows.length} rows to ${vscode.workspace.asRelativePath(target)}${note}.`,
    'Open File',
  );
  if (choice === 'Open File') {
    // A workbook is binary: hand it to the system's spreadsheet app instead of a text editor.
    await (format === 'xlsx' ? vscode.env.openExternal(target) : vscode.window.showTextDocument(target));
  }
}
