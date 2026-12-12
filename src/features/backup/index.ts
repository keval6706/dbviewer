import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { refuseDuckDb, resolveTarget } from '../monitor/target';
import { BackupPanel } from './panel';

/** Registers "Backup Database…" and "Restore Database…". */
const NO_BACKUP = "Data Studio cannot back up or restore DuckDB connections. Copy the file while it is not open, or run EXPORT DATABASE 'folder' in a SQL editor.";

export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.backupDatabase', async (node?: unknown) => {
      const target = await resolveTarget(ctx, node, 'Back up which connection?');
      if (!target || refuseDuckDb(ctx, target, NO_BACKUP)) return;
      BackupPanel.show(ctx, target, 'backup');
    }),
    ctx.command('dataStudio.restoreDatabase', async (node?: unknown) => {
      const target = await resolveTarget(ctx, node, 'Restore into which connection?');
      if (!target || refuseDuckDb(ctx, target, NO_BACKUP)) return;
      BackupPanel.show(ctx, target, 'restore');
    }),
  ];
}
