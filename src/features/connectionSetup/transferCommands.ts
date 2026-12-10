/** "Export Connections…" and "Import Connections…". Secrets are never written or read. */
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { ConnectionStore } from '../../connections/store';
import { buildExport, duplicateNames, IMPORT_MAX_BYTES, ImportError, parseImport, planImport, type DuplicateMode } from './transfer';

const JSON_FILTER = { 'Data Studio connections': ['json'], 'All files': ['*'] };

function defaultUri(name: string): vscode.Uri | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  return folder ? vscode.Uri.joinPath(folder, name) : undefined;
}

export async function exportConnections(store: ConnectionStore): Promise<void> {
  const all = store.list().sort((a, b) => a.name.localeCompare(b.name));
  if (!all.length) {
    void vscode.window.showInformationMessage('There are no connections to export.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    all.map((config) => ({ label: config.name, description: [config.folder, config.dialect].filter(Boolean).join(' · '), picked: true, config })),
    { title: 'Export Connections', placeHolder: 'Choose the connections to export. Passwords and SSH secrets are never exported.', canPickMany: true },
  );
  if (!picked?.length) return;
  const target = await vscode.window.showSaveDialog({ defaultUri: defaultUri('data-studio-connections.json'), filters: JSON_FILTER, saveLabel: 'Export' });
  if (!target) return;
  const text = `${JSON.stringify(buildExport(picked.map((p) => p.config)), null, 2)}\n`;
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  void vscode.window.showInformationMessage(
    `Exported ${picked.length} connection${picked.length === 1 ? '' : 's'} to ${vscode.workspace.asRelativePath(target)}. Passwords and SSH secrets are not included.`,
  );
}

async function readImportFile(uri: vscode.Uri): Promise<string> {
  const info = await vscode.workspace.fs.stat(uri);
  if (info.size > IMPORT_MAX_BYTES) throw new ImportError('The file is too large to be a connections export.');
  return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
}

async function askDuplicateMode(names: readonly string[]): Promise<DuplicateMode | undefined> {
  if (!names.length) return 'skip';
  const shown = names.slice(0, 5).map((n) => `"${n}"`).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  const choice = await vscode.window.showWarningMessage(
    `${names.length} connection${names.length === 1 ? '' : 's'} in the file already exist${names.length === 1 ? 's' : ''}: ${shown}.`,
    { modal: true, detail: 'Skip them, or import them as copies with a numbered name.' },
    'Skip Duplicates',
    'Import as Copies',
  );
  return choice === 'Skip Duplicates' ? 'skip' : choice === 'Import as Copies' ? 'copy' : undefined;
}

function summary(added: number, skipped: readonly string[], invalid: readonly { name: string; errors: readonly string[] }[]): string {
  const parts = [`Imported ${added} connection${added === 1 ? '' : 's'}.`];
  if (skipped.length) parts.push(`Skipped ${skipped.length} with an existing name.`);
  if (invalid.length) parts.push(`Skipped ${invalid.length} invalid: ${invalid.slice(0, 3).map((i) => `${i.name} (${i.errors[0]})`).join(', ')}.`);
  if (added) parts.push('Enter passwords by editing each connection.');
  return parts.join(' ');
}

export async function importConnections(store: ConnectionStore, refresh: () => void): Promise<void> {
  const [uri] = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: JSON_FILTER, openLabel: 'Import', defaultUri: defaultUri('') })) ?? [];
  if (!uri) return;
  let parsed;
  try {
    parsed = parseImport(await readImportFile(uri), randomUUID);
  } catch (error) {
    if (error instanceof ImportError) {
      void vscode.window.showErrorMessage(`Could not import connections: ${error.message}`);
      return;
    }
    throw error;
  }
  if (!parsed.connections.length) {
    void vscode.window.showErrorMessage(summary(0, [], parsed.invalid));
    return;
  }
  const mode = await askDuplicateMode(duplicateNames(store.list(), parsed.connections));
  if (!mode) return;
  const { toAdd, skipped } = planImport(store.list(), parsed.connections, mode);
  for (const config of toAdd) {
    await store.save(config, { password: '', sshSecret: '' });
  }
  refresh();
  const message = summary(toAdd.length, skipped, parsed.invalid);
  void (parsed.invalid.length ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));
}
