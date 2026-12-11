import * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { SqliteFileOverview, type SqliteOverviewStatus } from './overview';

/** View type of the custom editor contributed in package.json for SQLite file extensions. */
export const SQLITE_FILE_VIEW_TYPE = 'dataStudio.sqliteFile';

/** Read-only custom editor: Data Studio never edits the file through VS Code's document model. */
class SqliteFileEditorProvider implements vscode.CustomReadonlyEditorProvider {
  constructor(private readonly ctx: FeatureContext) {}

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => undefined };
  }

  resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): void {
    SqliteFileOverview.attach(this.ctx, panel, document.uri);
  }
}

/** The overviews open right now, for the extension-host tests. */
export function sqliteFileOverviews(): readonly SqliteOverviewStatus[] {
  return SqliteFileOverview.status();
}

/** Opens SQLite files clicked in the Explorer in a Data Studio overview instead of the binary-file notice. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    vscode.window.registerCustomEditorProvider(SQLITE_FILE_VIEW_TYPE, new SqliteFileEditorProvider(ctx), {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
  ];
}
