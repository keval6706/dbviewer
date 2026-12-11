/** "Duplicate Connection": a copy with a new id, a free name, the same folder and the same saved secrets. */
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { ConnectionConfig } from '../../connections/model';
import type { ConnectionStore } from '../../connections/store';
import { uniqueCopyName } from './duplicateName';

export async function duplicateConnection(store: ConnectionStore, node: unknown, refresh: () => void): Promise<ConnectionConfig | undefined> {
  const id = (node as { type?: unknown; config?: { id?: unknown } } | undefined)?.type === 'connection'
    ? (node as { config: { id: unknown } }).config.id
    : undefined;
  const original = typeof id === 'string' ? store.get(id) : undefined;
  if (!original) {
    void vscode.window.showInformationMessage('Right-click a connection in the Connections view to duplicate it.');
    return undefined;
  }
  const copy: ConnectionConfig = {
    ...original,
    id: randomUUID(),
    name: uniqueCopyName(original.name, store.list().map((c) => c.name)),
  };
  // Secrets are read and written straight through SecretStorage; they are never logged or shown.
  await store.save(copy, await store.getSecrets(original.id));
  refresh();
  vscode.window.setStatusBarMessage(`Created "${copy.name}"`, 3000);
  return copy;
}
