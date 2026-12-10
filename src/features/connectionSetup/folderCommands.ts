/** "Move to Folder…" on connections and "Rename Folder…" on connection folders. */
import * as vscode from 'vscode';
import type { ConnectionStore } from '../../connections/store';
import type { ExplorerNode } from '../../tree/explorer';
import { folderNameIssue, listFolders, moveToFolder, renameFolder } from './folders';
import { normalizeFolder } from '../../shared/connectionRules';

type ConnectionNode = Extract<ExplorerNode, { type: 'connection' }>;
type FolderNode = Extract<ExplorerNode, { type: 'connectionFolder' }>;

const NEW_FOLDER = '$(new-folder) New Folder…';
const NO_FOLDER = '$(close) Remove from Folder';

function isNode<T extends ExplorerNode['type']>(node: unknown, type: T): node is Extract<ExplorerNode, { type: T }> {
  return Boolean(node) && typeof node === 'object' && (node as { type?: unknown }).type === type;
}

async function askFolderName(title: string, value = ''): Promise<string | undefined> {
  const name = await vscode.window.showInputBox({
    title,
    prompt: 'Folder name',
    value,
    ignoreFocusOut: true,
    validateInput: (text) => folderNameIssue(text, false),
  });
  return name === undefined ? undefined : normalizeFolder(name);
}

export async function moveConnectionToFolder(store: ConnectionStore, node: unknown, refresh: () => void): Promise<void> {
  if (!isNode(node, 'connection')) {
    void vscode.window.showInformationMessage('Right-click a connection in the Connections view to move it to a folder.');
    return;
  }
  const config = store.get((node as ConnectionNode).config.id);
  if (!config) return;
  const folders = listFolders(store.list()).filter((f) => f !== config.folder);
  const items = [...folders.map((label) => ({ label })), { label: NEW_FOLDER }, ...(config.folder ? [{ label: NO_FOLDER }] : [])];
  const picked = await vscode.window.showQuickPick(items, { title: `Move "${config.name}" to Folder`, placeHolder: 'Choose a folder' });
  if (!picked) return;
  const target = picked.label === NO_FOLDER ? '' : picked.label === NEW_FOLDER ? await askFolderName('New Folder') : picked.label;
  if (target === undefined) return;
  await store.updateConfigs(moveToFolder(store.list(), [config.id], target));
  refresh();
}

export async function renameConnectionFolder(store: ConnectionStore, node: unknown, refresh: () => void): Promise<void> {
  if (!isNode(node, 'connectionFolder')) {
    void vscode.window.showInformationMessage('Right-click a folder in the Connections view to rename it.');
    return;
  }
  const from = (node as FolderNode).name;
  const to = await askFolderName(`Rename Folder "${from}"`, from);
  if (!to || to === from) return;
  const merging = listFolders(store.list()).includes(to);
  await store.updateConfigs(renameFolder(store.list(), from, to));
  refresh();
  if (merging) void vscode.window.showInformationMessage(`Moved the connections of "${from}" into the existing folder "${to}".`);
}
