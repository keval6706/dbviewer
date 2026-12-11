import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { EditorConnections } from '../query/editorConnections';
import { catalogFor, statementAtCaret } from './provider';
import type { SchemaCache } from './schemaCache';
import { EXPAND_STAR_LABEL, starReplacement } from './smartCompletions';
import { starAt } from './sqlCaret';
import { parseScope } from './sqlScope';

/** Lightbulb on a select-list `*` (or `t.*`): replace it with the table's columns. */
export class ExpandStarCodeActionProvider implements vscode.CodeActionProvider {
  static readonly kinds: readonly vscode.CodeActionKind[] = [vscode.CodeActionKind.RefactorRewrite];

  constructor(
    private readonly manager: ConnectionManager,
    private readonly editors: EditorConnections,
    private readonly cache: SchemaCache,
  ) {}

  async provideCodeActions(document: vscode.TextDocument, range: vscode.Range | vscode.Selection): Promise<vscode.CodeAction[]> {
    const catalog = catalogFor(document, this.manager, this.editors, this.cache);
    if (!catalog) return [];
    const offset = document.offsetAt(range.start);
    const statement = statementAtCaret(document, offset, catalog.scope.dialect === 'mysql');
    try {
      const target = starAt(parseScope(statement.text, catalog.scope.dialect), statement.caret, 'touching');
      if (!target) return [];
      const text = await starReplacement(catalog, target);
      if (text === null) return [];
      const action = new vscode.CodeAction(EXPAND_STAR_LABEL, vscode.CodeActionKind.RefactorRewrite);
      action.edit = new vscode.WorkspaceEdit();
      const start = document.positionAt(statement.start + target.start);
      const end = document.positionAt(statement.start + target.end);
      action.edit.replace(document.uri, new vscode.Range(start, end), text);
      return [action];
    } catch {
      // Best effort, like completion: a metadata error just means no lightbulb.
      return [];
    }
  }
}
