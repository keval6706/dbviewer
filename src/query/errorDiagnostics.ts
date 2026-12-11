import * as vscode from 'vscode';
import type { QueryErrorDetail } from '../shared/types';

/**
 * Squiggles under the spot where the server said a statement failed. Cleared when the document
 * runs again, changes, or closes.
 */
export class ErrorDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('dataStudio.queryErrors');
  private readonly disposables: vscode.Disposable[] = [
    this.collection,
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length > 0) this.clear(event.document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => this.clear(document)),
  ];

  clear(document: vscode.TextDocument): void {
    this.collection.delete(document.uri);
  }

  /** Marks the word at `offset` (or one character) with the error. */
  report(document: vscode.TextDocument, offset: number, detail: QueryErrorDetail): void {
    const start = document.positionAt(offset);
    const range = document.getWordRangeAtPosition(start) ?? new vscode.Range(start, start.translate(0, 1));
    const diagnostic = new vscode.Diagnostic(range, detail.hint ? `${detail.message}\nHint: ${detail.hint}` : detail.message, vscode.DiagnosticSeverity.Error);
    diagnostic.source = 'Data Studio';
    if (detail.sqlState) diagnostic.code = detail.sqlState;
    this.collection.set(document.uri, [diagnostic]);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
