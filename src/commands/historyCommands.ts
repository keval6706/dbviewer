import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { EditorConnections } from '../query/editorConnections';
import { validateQueryName, type HistoryEntry, type QueryHistory, type SavedQueries, type SavedQuery } from '../query/history';
import { firstLine, timeAgo, type HistoryNode, type SavedNode } from '../tree/historyViews';

interface Source {
  readonly sql: string;
  readonly connectionId?: string;
  readonly database?: string;
}

/** Opens SQL in a new editor bound to its connection, when that connection still exists. */
export async function openSql(
  manager: ConnectionManager,
  editors: EditorConnections,
  source: Source,
): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument({ language: 'sql', content: `${source.sql}\n` });
  if (source.connectionId && manager.store.get(source.connectionId)) {
    await editors.set(document, source.connectionId, source.database);
  }
  return vscode.window.showTextDocument(document, { preview: false });
}

export function sourceOf(node: unknown): Source | undefined {
  const n = node as HistoryNode | SavedNode | undefined;
  if (n?.type === 'history') return n.entry;
  if (n?.type === 'saved') return n.query;
  return undefined;
}

/** Saves the selection (or the whole editor), or a history entry, under a name. */
export async function saveQuery(saved: SavedQueries, editors: EditorConnections, node?: unknown): Promise<void> {
  let source = sourceOf(node);
  if (!source) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage('Open a SQL editor, or pick a history entry, to save a query.');
      return;
    }
    const sql = editor.selection.isEmpty ? editor.document.getText() : editor.document.getText(editor.selection);
    source = { sql, connectionId: editors.get(editor.document), database: editors.database(editor.document) };
  }
  if (!source.sql.trim()) {
    void vscode.window.showInformationMessage('There is no SQL to save.');
    return;
  }
  const name = await vscode.window.showInputBox({
    title: 'Save Query',
    prompt: 'A name to find this query by',
    value: firstLine(source.sql, 40),
    validateInput: validateQueryName,
  });
  if (name === undefined) return;
  await saved.add({ name, sql: source.sql, connectionId: source.connectionId, database: source.database });
  vscode.window.setStatusBarMessage(`Saved query "${name.trim()}"`, 3000);
}

export async function renameSaved(saved: SavedQueries, node: unknown): Promise<void> {
  const query = (node as SavedNode | undefined)?.query;
  if (!query) return;
  const name = await vscode.window.showInputBox({ title: 'Rename Saved Query', value: query.name, validateInput: validateQueryName });
  if (name !== undefined) await saved.rename(query.id, name);
}

export async function deleteSaved(saved: SavedQueries, node: unknown): Promise<void> {
  const query = (node as SavedNode | undefined)?.query;
  if (!query) return;
  const answer = await vscode.window.showWarningMessage(`Delete the saved query "${query.name}"?`, { modal: true }, 'Delete');
  if (answer === 'Delete') await saved.remove(query.id);
}

export async function clearHistory(history: QueryHistory): Promise<void> {
  const answer = await vscode.window.showWarningMessage(
    `Delete all ${history.list().length} entries from the query history on this machine?`,
    { modal: true },
    'Clear History',
  );
  if (answer === 'Clear History') await history.clear();
}

type Pick = vscode.QuickPickItem & { readonly source: HistoryEntry | SavedQuery };

/** One searchable list of saved queries and history. Returns the chosen item. */
export async function searchQueries(
  history: QueryHistory,
  saved: SavedQueries,
  manager: ConnectionManager,
): Promise<HistoryEntry | SavedQuery | undefined> {
  const connectionName = (id?: string) => (id ? manager.store.get(id)?.name ?? 'removed connection' : 'no connection');
  const items: (Pick | vscode.QuickPickItem)[] = [];
  const savedList = saved.list();
  if (savedList.length) {
    items.push({ label: 'Saved', kind: vscode.QuickPickItemKind.Separator });
    items.push(
      ...savedList.map((q): Pick => ({ label: `$(star-full) ${q.name}`, description: connectionName(q.connectionId), detail: firstLine(q.sql, 160), source: q })),
    );
  }
  const historyList = history.list();
  if (historyList.length) {
    items.push({ label: 'History', kind: vscode.QuickPickItemKind.Separator });
    items.push(
      ...historyList.map((e): Pick => ({
        label: `${e.error ? '$(error)' : '$(history)'} ${firstLine(e.sql, 100)}`,
        description: `${connectionName(e.connectionId)}${e.database ? `/${e.database}` : ''} · ${timeAgo(e.at)}`,
        detail: e.sql.length > 100 ? firstLine(e.sql, 200) : undefined,
        source: e,
      })),
    );
  }
  if (!items.length) {
    void vscode.window.showInformationMessage('No saved queries or history yet. Run some SQL first.');
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(items, {
    title: 'Saved Queries and History',
    placeHolder: 'Type to search the SQL',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked && 'source' in picked ? (picked as Pick).source : undefined;
}
