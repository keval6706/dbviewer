/** "Data Studio: Go to Table/Object…": one picker over the catalogs of all connections. */
import * as vscode from 'vscode';
import type { ConnectionManager } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import { errorMessage } from '../../util/errors';
import type { CatalogCache } from './cache';
import { entryNode, isRelation, toPickItem, type CatalogEntry } from './model';

type PickItem = vscode.QuickPickItem & {
  readonly entry?: CatalogEntry;
  /** Set on "connect and search" items of saved connections that are not open. */
  readonly connectId?: string;
};

/** Opens a table the way a tree click does (and records it in Recent); other objects show their CREATE statement. */
export async function openEntry(entry: CatalogEntry): Promise<void> {
  const command = isRelation(entry) ? 'dataStudio.openTable' : 'dataStudio.showCreateStatement';
  await vscode.commands.executeCommand(command, entryNode(entry));
}

interface PickerState {
  readonly loaded: Map<string, readonly CatalogEntry[]>;
  readonly failed: Map<string, string>;
  readonly loading: Set<string>;
  readonly offline: Set<string>;
}

function buildItems(configs: readonly ConnectionConfig[], state: PickerState): PickItem[] {
  const entries = configs.flatMap((c) => [...(state.loaded.get(c.id) ?? [])].map((e): PickItem => ({ ...toPickItem(e), entry: e })));
  const failures = configs
    .filter((c) => state.failed.has(c.id))
    .map((c): PickItem => ({ label: `$(error) ${c.name}`, description: state.failed.get(c.id), alwaysShow: true, connectId: c.id }));
  const offline = configs
    .filter((c) => state.offline.has(c.id))
    .map((c): PickItem => ({
      label: `$(plug) ${c.name}`,
      description: state.loading.has(c.id) ? 'connecting…' : 'not connected · pick to connect and search it',
      alwaysShow: true,
      connectId: c.id,
    }));
  const extra = [...failures, ...offline];
  return extra.length ? [...entries, { label: 'Other connections', kind: vscode.QuickPickItemKind.Separator }, ...extra] : entries;
}

export async function showGoToObject(manager: ConnectionManager, cache: CatalogCache): Promise<void> {
  const configs = manager.store.list();
  if (configs.length === 0) {
    void vscode.window.showInformationMessage('Add a database connection first.');
    return;
  }
  const state: PickerState = {
    loaded: new Map(),
    failed: new Map(),
    loading: new Set(),
    offline: new Set(configs.filter((c) => !manager.isConnected(c.id)).map((c) => c.id)),
  };
  const picker = vscode.window.createQuickPick<PickItem>();
  picker.title = 'Go to Table/Object';
  picker.placeholder = 'Table, view, function or sequence name';
  picker.matchOnDescription = true;
  picker.keepScrollPosition = true;
  const render = () => {
    picker.items = buildItems(configs, state);
    picker.busy = state.loading.size > 0;
  };
  const load = (id: string) => {
    state.loading.add(id);
    state.failed.delete(id);
    render();
    cache
      .get(id)
      .then((entries) => {
        state.loaded.set(id, entries);
        state.offline.delete(id);
      })
      .catch((error: unknown) => state.failed.set(id, errorMessage(error)))
      .finally(() => {
        state.loading.delete(id);
        render();
      });
  };
  picker.onDidAccept(() => {
    const [item] = picker.selectedItems;
    if (item?.connectId) {
      if (!state.loading.has(item.connectId)) load(item.connectId);
      return;
    }
    if (item?.entry) {
      const { entry } = item;
      picker.hide();
      void openEntry(entry).catch((error: unknown) => void vscode.window.showErrorMessage(`Could not open ${entry.name}: ${errorMessage(error)}`));
    }
  });
  picker.onDidHide(() => picker.dispose());
  render();
  picker.show();
  configs.filter((c) => manager.isConnected(c.id)).forEach((c) => load(c.id));
}

/** A plain description of a picker entry, returned by the dataStudio.listObjects command (used by tests). */
export interface ListedObject {
  readonly label: string;
  readonly description: string;
  readonly kind: CatalogEntry['kind'];
  readonly connectionId: string;
  readonly database?: string;
  readonly schema: string;
  readonly name: string;
}

/** The picker entries of every open connection. */
export async function listObjects(manager: ConnectionManager, cache: CatalogCache): Promise<ListedObject[]> {
  const ids = manager.store.list().filter((c) => manager.isConnected(c.id)).map((c) => c.id);
  const lists = await Promise.all(ids.map((id) => cache.get(id)));
  return lists.flat().map((entry) => {
    const item = toPickItem(entry);
    return {
      label: item.label,
      description: item.description,
      kind: entry.kind,
      connectionId: entry.scope.connectionId,
      ...(entry.scope.database !== undefined ? { database: entry.scope.database } : {}),
      schema: entry.schema,
      name: entry.name,
    };
  });
}
