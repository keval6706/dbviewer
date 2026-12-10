import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { MonitorPanel } from './panel';
import { resolveTarget } from './target';

/** Registers "Open Monitor": sessions, locks and server information for a connection. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.openMonitor', async (node?: unknown) => {
      const target = await resolveTarget(ctx, node, 'Monitor which connection?');
      if (target) MonitorPanel.show(ctx, target);
    }),
  ];
}
