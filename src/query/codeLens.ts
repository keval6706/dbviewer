import * as vscode from 'vscode';
import { splitStatements } from '../sql/splitStatements';
import type { EditorConnections } from './editorConnections';
import type { ConnectionManager } from '../connections/manager';

const MAX_LENSES = 500;

/** Adds a "Run" link above every statement in a SQL file. */
export class RunCodeLensProvider implements vscode.CodeLensProvider {
  constructor(
    private readonly editors: EditorConnections,
    private readonly manager: ConnectionManager,
    readonly onDidChangeCodeLenses: vscode.Event<void>,
  ) {}

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const connectionId = this.editors.get(document);
    const dialect = connectionId ? this.manager.store.get(connectionId)?.dialect : undefined;
    const spans = splitStatements(document.getText(), dialect === 'mysql').slice(0, MAX_LENSES);
    return spans.map((span) => {
      const range = new vscode.Range(document.positionAt(span.start), document.positionAt(span.start));
      return new vscode.CodeLens(range, {
        title: '$(play) Run',
        command: 'dataStudio.runRange',
        arguments: [document.uri, span.start, span.end],
      });
    });
  }
}
