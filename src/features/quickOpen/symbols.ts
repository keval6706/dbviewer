/** Workspace Symbols (Cmd/Ctrl+T) for database objects of open connections; opening one shows its CREATE statement. */
import * as vscode from 'vscode';
import type { ConnectionManager } from '../../connections/manager';
import { generateDdl } from '../ddl/generate';
import { parseDdlTarget } from '../ddl/target';
import type { CatalogCache } from './cache';
import { entryDescription, entryKindLabel, entryNode, searchEntries, type CatalogEntry, type EntryKind } from './model';
import { parseEntryRef, type EntryRef } from './entryRef';

export const DEFINITION_SCHEME = 'datastudio-object';
const MAX_SYMBOLS = 300;

const SYMBOL_KIND: Readonly<Record<EntryKind, vscode.SymbolKind>> = {
  table: vscode.SymbolKind.Struct,
  foreignTable: vscode.SymbolKind.Struct,
  view: vscode.SymbolKind.Interface,
  materializedView: vscode.SymbolKind.Interface,
  routine: vscode.SymbolKind.Function,
  sequence: vscode.SymbolKind.Number,
};

/** A read-only document showing the object's definition. */
export function definitionUri(entry: CatalogEntry): vscode.Uri {
  const ref: EntryRef = {
    connectionId: entry.scope.connectionId,
    ...(entry.scope.database !== undefined ? { database: entry.scope.database } : {}),
    kind: entry.kind,
    schema: entry.schema,
    name: entry.name,
    ...(entry.signature !== undefined ? { signature: entry.signature } : {}),
    ...(entry.routineKind !== undefined ? { routineKind: entry.routineKind } : {}),
  };
  const file = entry.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_') || 'object';
  return vscode.Uri.from({ scheme: DEFINITION_SCHEME, path: `/${entry.schema}/${file}.sql`, query: JSON.stringify(ref) });
}

export class ObjectSymbolProvider implements vscode.WorkspaceSymbolProvider {
  constructor(
    private readonly manager: ConnectionManager,
    private readonly cache: CatalogCache,
  ) {}

  async provideWorkspaceSymbols(query: string, token: vscode.CancellationToken): Promise<vscode.SymbolInformation[]> {
    const ids = this.manager.store.list().filter((c) => this.manager.isConnected(c.id)).map((c) => c.id);
    // A connection whose catalog cannot be read simply contributes no symbols.
    const lists = await Promise.all(ids.map((id) => this.cache.get(id).catch(() => [])));
    if (token.isCancellationRequested) return [];
    return searchEntries(lists.flat(), query, MAX_SYMBOLS).map(
      (entry) =>
        new vscode.SymbolInformation(
          `${entry.name}${entry.kind === 'routine' ? (entry.signature ?? '') : ''}`,
          SYMBOL_KIND[entry.kind],
          `${entryKindLabel(entry)} · ${entryDescription(entry)}`,
          new vscode.Location(definitionUri(entry), new vscode.Position(0, 0)),
        ),
    );
  }
}

/** Serves `datastudio-object:` documents: the CREATE statement, read from the database. */
export class DefinitionProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly manager: ConnectionManager) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const ref = parseEntryRef(uri.query);
    const config = ref ? this.manager.store.get(ref.connectionId) : undefined;
    if (!ref || !config) {
      return '-- This object is no longer available.\n';
    }
    const scope = { connectionId: ref.connectionId, connectionName: config.name, ...(ref.database !== undefined ? { database: ref.database } : {}) };
    const entry: CatalogEntry = { ...ref, scope };
    const target = parseDdlTarget(entryNode(entry));
    if (!target) {
      return '-- This object is no longer available.\n';
    }
    const adapter = await this.manager.adapter(ref.connectionId, ref.database);
    const ddl = await generateDdl(adapter, target);
    return `-- ${entryKindLabel(entry)} ${entry.schema}.${entry.name} · ${entryDescription(entry)}\n-- Read-only. Open it from "Data Studio: Go to Table/Object…" to browse or edit.\n\n${ddl}`;
  }
}
