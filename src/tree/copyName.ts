import * as vscode from 'vscode';
import type { Dialect } from '../shared/types';
import type { ExplorerNode } from './explorer';
import { copyText, nodeConnectionId } from './objectNames';

/** "Copy Name": puts the node's SQL name (quoted only where needed) on the clipboard. */
export async function copyNodeName(node: unknown, dialectOf: (connectionId: string) => Dialect | undefined): Promise<void> {
  if (typeof node !== 'object' || node === null || !('type' in node)) {
    void vscode.window.showInformationMessage('Right-click an item in the Connections view to copy its name.');
    return;
  }
  const n = node as ExplorerNode;
  const connectionId = nodeConnectionId(n);
  const text = copyText(n, connectionId ? dialectOf(connectionId) : undefined);
  if (text) {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`Copied ${text}`, 2000);
  }
}
