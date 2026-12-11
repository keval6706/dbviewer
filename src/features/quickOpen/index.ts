/**
 * Quick open for database objects: "Data Studio: Go to Table/Object…" and Workspace Symbols (Cmd/Ctrl+T).
 * Catalogs are read once per connection and cached until the tree is refreshed, an object is
 * created, renamed or dropped, or the connection closes.
 */
import * as vscode from 'vscode';
import { effectiveDatabase, type ConnectionManager } from '../../connections/manager';
import type { FeatureContext } from '../context';
import { CatalogCache, loadCatalog } from './cache';
import type { CatalogEntry } from './model';
import { listObjects, showGoToObject } from './quickPick';
import { DEFINITION_SCHEME, DefinitionProvider, ObjectSymbolProvider } from './symbols';

/** Reads one connection's catalog; PostgreSQL entries belong to the connection's default database. */
async function readCatalog(manager: ConnectionManager, connectionId: string): Promise<readonly CatalogEntry[]> {
  const config = manager.config(connectionId);
  const adapter = await manager.adapter(connectionId);
  const database = config.dialect === 'postgres' ? effectiveDatabase(config) : undefined;
  return loadCatalog(adapter, { connectionId, connectionName: config.name, ...(database !== undefined ? { database } : {}) });
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  const { manager } = ctx;
  const cache = new CatalogCache(
    async (id) =>
      vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Reading database objects' }, () => readCatalog(manager, id)),
  );
  return [
    ctx.onDidRefreshExplorer(() => cache.invalidate()),
    // A closed connection forgets its catalog; opening one has nothing cached to drop.
    manager.onDidChange((id) => {
      if (!manager.isConnected(id)) cache.invalidate(id);
    }),
    ctx.command('dataStudio.goToObject', () => showGoToObject(manager, cache)),
    // Registered directly (not through ctx.command) because it returns the list.
    vscode.commands.registerCommand('dataStudio.listObjects', () => listObjects(manager, cache)),
    vscode.languages.registerWorkspaceSymbolProvider(new ObjectSymbolProvider(manager, cache)),
    vscode.workspace.registerTextDocumentContentProvider(DEFINITION_SCHEME, new DefinitionProvider(manager)),
  ];
}
