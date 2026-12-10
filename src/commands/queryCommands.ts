import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { EditorConnections } from '../query/editorConnections';
import type { TableRef } from '../shared/types';
import { qualifiedName } from '../sql/dialect';
import type { ExplorerNode } from '../tree/explorer';

/** Where a new query editor should point, from a tree node or a table tab. */
export interface QueryTarget {
  readonly connectionId: string;
  readonly database?: string;
  readonly table?: TableRef;
  /** Run the starter query right away. */
  readonly run?: boolean;
}

const PREVIEW_ROWS = 100;

/** Accepts a tree node, a QueryTarget, or nothing (then the user picks a connection). */
export function toQueryTarget(arg: unknown): QueryTarget | undefined {
  if (typeof arg !== 'object' || arg === null) {
    return undefined;
  }
  const node = arg as ExplorerNode | QueryTarget;
  if ('type' in node) {
    switch (node.type) {
      case 'connection':
        return { connectionId: node.config.id };
      case 'database':
      case 'schema':
        return { ...node.scope };
      case 'table':
        return { ...node.scope, table: node.table };
      default:
        return undefined;
    }
  }
  return typeof node.connectionId === 'string' ? node : undefined;
}

export function starterSql(manager: ConnectionManager, target: QueryTarget | undefined): string {
  if (!target?.table) {
    return '';
  }
  const dialect = manager.config(target.connectionId).dialect;
  return `SELECT *\nFROM ${qualifiedName(dialect, target.table)}\nLIMIT ${PREVIEW_ROWS};\n`;
}

/** Opens an untitled SQL editor bound to the target's connection and database. */
export async function openQueryEditor(
  manager: ConnectionManager,
  editors: EditorConnections,
  target: QueryTarget | undefined,
): Promise<vscode.TextEditor | undefined> {
  const document = await vscode.workspace.openTextDocument({ language: 'sql', content: starterSql(manager, target) });
  if (target) {
    await editors.set(document, target.connectionId, target.database);
  }
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  if (!target && !(await editors.pick(document))) {
    return editor;
  }
  // Put the cursor at the end so the user can start typing at once.
  const end = document.lineAt(document.lineCount - 1).range.end;
  editor.selection = new vscode.Selection(end, end);
  return editor;
}

/** Opens the definition of an index, constraint or trigger in a read-only-ish SQL editor. */
export async function showDefinition(node: unknown): Promise<void> {
  const leaf = node as Extract<ExplorerNode, { type: 'leaf' }> | undefined;
  if (!leaf?.definition) {
    return;
  }
  const document = await vscode.workspace.openTextDocument({ language: 'sql', content: `${leaf.definition.trim()}\n` });
  await vscode.window.showTextDocument(document, { preview: true });
}

export async function copyName(node: unknown): Promise<void> {
  const n = node as ExplorerNode | undefined;
  const text =
    n?.type === 'table'
      ? `${n.table.schema}.${n.table.name}`
      : n?.type === 'schema'
        ? n.schema
        : n?.type === 'database'
          ? n.name
          : n?.type === 'leaf'
            ? n.label
            : n?.type === 'connection'
              ? n.config.name
              : undefined;
  if (text) {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`Copied ${text}`, 2000);
  }
}
