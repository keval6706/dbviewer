/**
 * Connection setup: add from URL, find connections in workspace files, connection folders, duplicating,
 * and import/export of connection settings.
 */
import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { findConnectionsInWorkspace } from './discoverCommand';
import { duplicateConnection } from './duplicateCommand';
import { moveConnectionToFolder, renameConnectionFolder } from './folderCommands';
import { exportConnections, importConnections } from './transferCommands';
import { addConnectionFromUrl } from './urlCommand';

export function register(ctx: FeatureContext): vscode.Disposable[] {
  const { store, refreshExplorer } = ctx;
  return [
    ctx.command('dataStudio.addConnectionFromUrl', () => addConnectionFromUrl(store, refreshExplorer)),
    ctx.command('dataStudio.findConnections', () => findConnectionsInWorkspace(store, refreshExplorer)),
    ctx.command('dataStudio.duplicateConnection', (node: unknown) => duplicateConnection(store, node, refreshExplorer)),
    ctx.command('dataStudio.moveToFolder', (node: unknown) => moveConnectionToFolder(store, node, refreshExplorer)),
    ctx.command('dataStudio.renameFolder', (node: unknown) => renameConnectionFolder(store, node, refreshExplorer)),
    ctx.command('dataStudio.exportConnections', () => exportConnections(store)),
    ctx.command('dataStudio.importConnections', () => importConnections(store, refreshExplorer)),
  ];
}
