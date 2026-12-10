import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../../adapters/types';
import type { FeatureContext } from '../context';
import { generateDdl, generateEditScript } from './generate';
import { describeTarget, parseDdlTarget, type DdlTarget } from './target';

function requireTarget(node: unknown): DdlTarget {
  const target = parseDdlTarget(node);
  if (!target) {
    throw new Error('Run this command on a table, view or database object in the Connections view.');
  }
  return target;
}

/** Opens an untitled SQL editor bound to the target's connection and database. */
async function openSqlEditor(ctx: FeatureContext, target: DdlTarget, content: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument({ language: 'sql', content });
  await ctx.editors.set(document, target.scope.connectionId, target.scope.database);
  await vscode.window.showTextDocument(document, { preview: false });
  ctx.refreshCodeLenses();
}

async function withAdapter<T>(ctx: FeatureContext, target: DdlTarget, title: string, run: (adapter: DatabaseAdapter) => Promise<T>): Promise<T> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, async () => {
    const adapter = await ctx.manager.adapter(target.scope.connectionId, target.scope.database);
    return run(adapter);
  });
}

/** "Show CREATE Statement" and "Edit Definition" on tables, views and other schema objects. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.showCreateStatement', async (node: unknown) => {
      const target = requireTarget(node);
      const ddl = await withAdapter(ctx, target, `Reading the definition of ${describeTarget(target)}`, (adapter) => generateDdl(adapter, target));
      await openSqlEditor(ctx, target, ddl);
    }),
    ctx.command('dataStudio.editDefinition', async (node: unknown) => {
      const target = requireTarget(node);
      const script = await withAdapter(ctx, target, `Reading the definition of ${describeTarget(target)}`, (adapter) => generateEditScript(adapter, target));
      // Running the script goes through the normal SQL runner, so read-only and production checks apply.
      await openSqlEditor(ctx, target, script);
    }),
  ];
}
