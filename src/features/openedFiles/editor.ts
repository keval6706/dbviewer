import * as vscode from 'vscode';
import type { FileOverview, FileOverviewStatus } from './fileOverview';

/** A read-only custom editor whose tabs each hold an overview: Data Studio never edits the file through VS Code's document model. */
export interface OverviewEditor {
  readonly registration: vscode.Disposable;
  /** The overviews open right now, for the extension-host tests. */
  readonly overviews: () => readonly FileOverviewStatus[];
}

export function registerOverviewEditor(viewType: string, create: (panel: vscode.WebviewPanel, uri: vscode.Uri) => FileOverview): OverviewEditor {
  const open = new Set<FileOverview>();
  const provider: vscode.CustomReadonlyEditorProvider = {
    openCustomDocument: (uri) => ({ uri, dispose: () => undefined }),
    resolveCustomEditor: (document, panel) => {
      const overview = create(panel, document.uri);
      open.add(overview);
      panel.onDidDispose(() => open.delete(overview));
      void overview.load();
    },
  };
  return {
    registration: vscode.window.registerCustomEditorProvider(viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    overviews: () => [...open].map((overview) => overview.status()),
  };
}
