import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { registerOverviewEditor, type OverviewEditor } from '../openedFiles/editor';
import { FILE_VIEW_TYPES, type FileOverviewStatus } from '../openedFiles/fileOverview';
import { SqliteFileOverview } from './overview';

let editor: OverviewEditor | undefined;

/** The overviews open right now, for the extension-host tests. */
export function sqliteFileOverviews(): readonly FileOverviewStatus[] {
  return editor?.overviews() ?? [];
}

/** Opens SQLite files clicked in the Explorer in a Data Studio overview instead of the binary-file notice. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  editor = registerOverviewEditor(FILE_VIEW_TYPES.sqlite, (panel, uri) => new SqliteFileOverview(ctx, panel, uri));
  return [editor.registration];
}
