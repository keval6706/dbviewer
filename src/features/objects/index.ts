/**
 * Object management: create, rename, drop, empty and duplicate databases, schemas, tables, views,
 * columns, indexes and other objects from the Connections tree. Every action shows its exact SQL
 * first; destructive ones also ask the user to type the object's name.
 */
import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import { TablePanel } from '../../webview/tablePanel';
import type { FeatureContext } from '../context';
import { addColumn, createIndex, dropColumn, renameColumn } from './columnActions';
import { createDatabase, dropDatabase, renameDatabase } from './databaseActions';
import type { AffectedObjects, ObjectDeps } from './execute';
import { dropLeaf, renameLeaf } from './objectActions';
import { createSchema, dropSchema, renameSchema } from './schemaActions';
import { dropRelation, duplicateTable, newTable, refreshMaterializedView, renameRelation, truncateTable } from './tableActions';
import { parseObjectTarget, type ObjectTarget } from './target';
import { UnsupportedError } from './unsupported';
import { vscodeUi } from './ui';

type Handler = (deps: ObjectDeps, target: ObjectTarget) => Promise<void>;

async function rename(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  switch (target.kind) {
    case 'database':
      return renameDatabase(deps, target);
    case 'schema':
      return renameSchema(deps, target);
    case 'relation':
      return renameRelation(deps, target);
    case 'column':
      return renameColumn(deps, target);
    case 'leaf':
      return renameLeaf(deps, target);
    default:
      deps.ui.info('This item cannot be renamed.');
  }
}

async function drop(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  switch (target.kind) {
    case 'database':
      return dropDatabase(deps, target);
    case 'schema': {
      const dialect = deps.manager.config(target.scope.connectionId).dialect;
      return dialect === 'mysql' ? dropDatabase(deps, target) : dropSchema(deps, target);
    }
    case 'relation':
      return dropRelation(deps, target);
    case 'column':
      return dropColumn(deps, target);
    case 'leaf':
      return dropLeaf(deps, target);
    default:
      deps.ui.info('This item cannot be dropped.');
  }
}

const onRelation =
  (fn: (deps: ObjectDeps, target: Extract<ObjectTarget, { kind: 'relation' }>) => Promise<void>): Handler =>
  async (deps, target) =>
    target.kind === 'relation' ? fn(deps, target) : deps.ui.info('Run this command on a table in the Connections view.');

/** Command id → implementation. Exported so tests can call commands with their own UI. */
export const OBJECT_COMMANDS: Readonly<Record<string, Handler>> = {
  'dataStudio.createDatabase': createDatabase,
  'dataStudio.renameDatabase': renameDatabase,
  'dataStudio.dropDatabase': dropDatabase,
  'dataStudio.createSchema': createSchema,
  'dataStudio.renameSchema': renameSchema,
  'dataStudio.dropSchema': dropSchema,
  'dataStudio.newTable': newTable,
  'dataStudio.renameObject': rename,
  'dataStudio.dropObject': drop,
  'dataStudio.truncateTable': onRelation(truncateTable),
  'dataStudio.duplicateTable': onRelation(duplicateTable),
  'dataStudio.refreshMaterializedView': onRelation(refreshMaterializedView),
  'dataStudio.addColumn': addColumn,
  'dataStudio.createIndex': createIndex,
};

/** Runs one object command on a tree node; dialect limits are shown as information, not errors. */
export async function runObjectCommand(id: string, deps: ObjectDeps, node: unknown): Promise<void> {
  const handler = OBJECT_COMMANDS[id];
  const target = parseObjectTarget(node);
  if (!handler || !target) {
    deps.ui.error('Run this command from an item in the Connections view.');
    return;
  }
  try {
    await handler(deps, target);
  } catch (error) {
    if (error instanceof UnsupportedError) {
      deps.ui.info(error.message);
      return;
    }
    throw error;
  }
}

function matchesAffected(affected: AffectedObjects, defaultDatabase: string) {
  return (target: { connectionId: string; database?: string; table: { schema: string; name: string } }): boolean =>
    target.connectionId === affected.connectionId &&
    (affected.database === undefined || (target.database ?? defaultDatabase) === affected.database) &&
    (affected.schema === undefined || target.table.schema === affected.schema) &&
    (affected.table === undefined || target.table.name === affected.table);
}

/** Object-management commands for the Connections tree. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  const deps: ObjectDeps = {
    manager: ctx.manager,
    ui: vscodeUi,
    history: ctx.history,
    refreshExplorer: ctx.refreshExplorer,
    openEditor: async (scope, content) => {
      const document = await vscode.workspace.openTextDocument({ language: 'sql', content });
      await ctx.editors.set(document, scope.connectionId, scope.database);
      await vscode.window.showTextDocument(document, { preview: false });
      ctx.refreshCodeLenses();
    },
    closeTables: (affected) => {
      const config = ctx.manager.store.get(affected.connectionId);
      TablePanel.closeWhere(matchesAffected(affected, config ? effectiveDatabase(config) : ''));
    },
  };
  return Object.keys(OBJECT_COMMANDS).map((id) => ctx.command(id, (node: unknown) => runObjectCommand(id, deps, node)));
}
