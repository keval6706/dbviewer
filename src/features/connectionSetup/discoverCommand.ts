/** "Find Connections in Workspace": scan, let the user pick candidates, save them. */
import * as vscode from 'vscode';
import type { ConnectionStore } from '../../connections/store';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { saveNewConnection, takenNames } from './create';
import { candidateKey, dedupeCandidates, type DiscoveredConnection } from './discovery/candidate';
import { scanWorkspace } from './scan';
import { uniqueName } from './transfer';

const DIALECT_LABEL = { postgres: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite' } as const;

type Item = vscode.QuickPickItem & { readonly candidate: DiscoveredConnection };

/** What the pick list shows: never the password, only whether one was found. */
function toItem(c: DiscoveredConnection): Item {
  const target = c.dialect === 'sqlite' ? c.filePath : `${c.user}@${c.host}:${c.port}${c.database ? `/${c.database}` : ''}`;
  return {
    label: c.name,
    description: `${DIALECT_LABEL[c.dialect]} · ${target}`,
    detail: `${c.source} · ${c.origin}${c.dialect !== 'sqlite' ? (c.password ? ' · password found' : ' · no password') : ''}`,
    picked: true,
    candidate: c,
  };
}

async function createAll(store: ConnectionStore, candidates: readonly DiscoveredConnection[]): Promise<{ added: string[]; failed: string[] }> {
  const taken = takenNames(store);
  const added: string[] = [];
  const failed: string[] = [];
  for (const c of candidates) {
    const name = uniqueName(c.name, taken);
    try {
      await saveNewConnection(store, { ...c, name }, c.password);
      taken.add(name.toLowerCase());
      added.push(name);
    } catch (error) {
      failed.push(`${name}: ${errorMessage(error)}`);
    }
  }
  return { added, failed };
}

export async function findConnectionsInWorkspace(store: ConnectionStore, refresh: () => void): Promise<void> {
  if (!vscode.workspace.workspaceFolders?.length) {
    void vscode.window.showInformationMessage('Open a folder first: Data Studio looks for database settings in the workspace files.');
    return;
  }
  const found = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Looking for database connections in the workspace…', cancellable: true },
    (_progress, token) => scanWorkspace(token),
  );
  const saved = new Set(store.list().map(candidateKey));
  const unique = dedupeCandidates(found);
  const fresh = unique.filter((c) => !saved.has(candidateKey(c)));
  if (!fresh.length) {
    void vscode.window.showInformationMessage(
      unique.length
        ? 'Every connection found in the workspace is already saved.'
        : 'No database settings found in .env, docker-compose, config/database.yml or application.properties/yml files.',
    );
    return;
  }
  const picked = await vscode.window.showQuickPick(fresh.map(toItem), {
    title: `Found ${fresh.length} connection${fresh.length === 1 ? '' : 's'}${unique.length > fresh.length ? ` (${unique.length - fresh.length} already saved)` : ''}`,
    placeHolder: 'Choose the connections to add. Passwords are stored in the OS keychain.',
    canPickMany: true,
    matchOnDescription: true,
    matchOnDetail: true,
    ignoreFocusOut: true,
  });
  if (!picked?.length) return;
  const { added, failed } = await createAll(store, picked.map((item) => item.candidate));
  refresh();
  if (failed.length) {
    log.warn(`Could not add ${failed.length} discovered connection(s)`);
    void vscode.window.showWarningMessage(`Added ${added.length} connection(s). Could not add ${failed.length}: ${failed.join('; ')}`);
  } else {
    void vscode.window.showInformationMessage(`Added ${added.length} connection${added.length === 1 ? '' : 's'}: ${added.join(', ')}.`);
  }
}
