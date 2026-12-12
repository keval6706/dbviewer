import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { registerOverviewEditor, type OverviewEditor } from '../openedFiles/editor';
import { FILE_VIEW_TYPES, type FileOverviewStatus } from '../openedFiles/fileOverview';
import { queryWithDuckDb } from './actions';
import { DuckDbFileOverview } from './overview';

let editor: OverviewEditor | undefined;

/** The overviews open right now, for the extension-host tests. */
export function duckDbFileOverviews(): readonly FileOverviewStatus[] {
  return editor?.overviews() ?? [];
}

/** Opens Parquet files and DuckDB databases clicked in the Explorer, and "Query with DuckDB" on data files. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  editor = registerOverviewEditor(FILE_VIEW_TYPES.duckdb, (panel, uri) => new DuckDbFileOverview(ctx, panel, uri));
  return [editor.registration, ctx.command('dataStudio.queryWithDuckDB', (uri?: unknown) => queryWithDuckDb(ctx, uri))];
}
