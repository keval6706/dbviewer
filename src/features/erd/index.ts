import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { ErdPanel } from './panel';
import { resolveErdTarget } from './target';

/** "Show ER Diagram" on connections, PostgreSQL databases and schemas. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.showErDiagram', async (node?: unknown) => {
      const target = await resolveErdTarget(ctx, node);
      if (target) {
        ErdPanel.show(ctx, target);
      }
    }),
  ];
}
