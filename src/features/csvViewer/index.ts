import * as vscode from 'vscode';
import { CSV_EXTENSIONS } from '../../shared/csvViewerProtocol';
import type { FeatureContext } from '../context';
import { CsvViewerPage, type CsvViewerStatus } from './page';

/** The custom editor contributed in package.json. */
export const CSV_VIEW_TYPE = 'dataStudio.csvViewer';

const pages = new Set<CsvViewerPage>();

/** The viewers open right now, for the extension-host tests. */
export function csvViewers(): readonly CsvViewerStatus[] {
  return [...pages].map((page) => page.status());
}

const isCsv = (uri: vscode.Uri): boolean => CSV_EXTENSIONS.some((extension) => uri.path.toLowerCase().endsWith(`.${extension}`));

/** From the text editor back to the viewer. */
async function openCsvViewer(uri: unknown): Promise<void> {
  const file = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
  if (!file || !isCsv(file)) {
    void vscode.window.showInformationMessage('Open a .csv or .tsv file first.');
    return;
  }
  await vscode.commands.executeCommand('vscode.openWith', file, CSV_VIEW_TYPE);
}

/** Opens CSV files as a table. They need no connection and no database engine. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  const provider: vscode.CustomReadonlyEditorProvider = {
    openCustomDocument: (uri) => ({ uri, dispose: () => undefined }),
    resolveCustomEditor: ({ uri }, panel) => {
      const page = new CsvViewerPage(ctx, panel, uri);
      pages.add(page);
      panel.onDidDispose(() => pages.delete(page));
      void page.load();
    },
  };
  return [
    vscode.window.registerCustomEditorProvider(CSV_VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    ctx.command('dataStudio.openCsvViewer', (uri?: unknown) => openCsvViewer(uri)),
  ];
}
