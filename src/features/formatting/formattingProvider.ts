import * as vscode from 'vscode';
import type { Dialect } from '../../shared/types';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import { formatSqlRange, formatSqlText, normalizeSettings, type FormatSettings } from './formatSql';

function settings(): FormatSettings {
  const config = vscode.workspace.getConfiguration('dataStudio.format');
  return normalizeSettings({ keywordCase: config.get('keywordCase'), indent: config.get('indent') });
}

/** The dialect of the connection the document runs against; undefined when it has none. */
function dialectFor(ctx: FeatureContext, document: vscode.TextDocument): Dialect | undefined {
  const id = ctx.editors.get(document);
  return id ? ctx.store.get(id)?.dialect : undefined;
}

/** Shows why formatting failed; the document is left unchanged. */
function reportFailure(error: string): vscode.TextEdit[] {
  log.warn(`SQL formatting failed: ${error}`);
  void vscode.window.showWarningMessage(`Data Studio could not format this SQL, so it was left unchanged. ${error}`);
  return [];
}

function fullRange(document: vscode.TextDocument): vscode.Range {
  return new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
}

/** Edits that format the whole document, or none when formatting failed or changed nothing. */
export function documentEdits(ctx: FeatureContext, document: vscode.TextDocument): vscode.TextEdit[] {
  const text = document.getText();
  const outcome = formatSqlText(text, dialectFor(ctx, document), settings());
  if (!outcome.ok) {
    return reportFailure(outcome.error);
  }
  const formatted = text.endsWith('\n') && !outcome.text.endsWith('\n') ? `${outcome.text}\n` : outcome.text;
  return formatted === text ? [] : [vscode.TextEdit.replace(fullRange(document), formatted)];
}

/** Edits that format a range, indented like the range's first line. */
export function rangeEdits(ctx: FeatureContext, document: vscode.TextDocument, range: vscode.Range): vscode.TextEdit[] {
  const text = document.getText(range);
  const lineText = document.lineAt(range.start.line).text;
  const baseIndent = /^\s*/.exec(lineText)?.[0] ?? '';
  const outcome = formatSqlRange(text, baseIndent, dialectFor(ctx, document), settings());
  if (!outcome.ok) {
    return reportFailure(outcome.error);
  }
  return outcome.text === text ? [] : [vscode.TextEdit.replace(range, outcome.text)];
}

/** "Data Studio: Format SQL": formats the selection, or the whole file, with this formatter. */
async function formatCommand(ctx: FeatureContext): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage('Open a SQL file to format it.');
    return;
  }
  const { document, selection } = editor;
  const edits = selection.isEmpty ? documentEdits(ctx, document) : rangeEdits(ctx, document, selection);
  if (edits.length === 0) {
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, edits);
  await vscode.workspace.applyEdit(edit);
}

export function registerFormatting(ctx: FeatureContext): vscode.Disposable[] {
  const selector: vscode.DocumentSelector = [{ language: 'sql' }];
  return [
    vscode.languages.registerDocumentFormattingEditProvider(selector, {
      provideDocumentFormattingEdits: (document) => documentEdits(ctx, document),
    }),
    vscode.languages.registerDocumentRangeFormattingEditProvider(selector, {
      provideDocumentRangeFormattingEdits: (document, range) => rangeEdits(ctx, document, range),
    }),
    ctx.command('dataStudio.formatSql', () => formatCommand(ctx)),
  ];
}
