import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { resolveTarget } from '../monitor/target';
import { BackupPanel } from './panel';

/** Registers "Backup Database…" and "Restore Database…". */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.backupDatabase', async (node?: unknown) => {
      const target = await resolveTarget(ctx, node, 'Back up which connection?');
      if (target) BackupPanel.show(ctx, target, 'backup');
    }),
    ctx.command('dataStudio.restoreDatabase', async (node?: unknown) => {
      const target = await resolveTarget(ctx, node, 'Restore into which connection?');
      if (target) BackupPanel.show(ctx, target, 'restore');
    }),
  ];
}
