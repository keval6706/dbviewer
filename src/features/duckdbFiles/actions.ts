import * as vscode from 'vscode';
import { viewNameFor } from '../../adapters/duckdb/dataFile';
import { dataFileFormat } from '../../shared/duckdbFiles';
import { qualifiedName } from '../../sql/dialect';
import type { FeatureContext } from '../context';
import { connectionForFile } from '../openedFiles/connection';
import { exportQuery } from '../runToFile/exportQuery';

/** Writes every row of an opened data file to a file in a format of the user's choice. */
export async function exportFileView(ctx: FeatureContext, connectionId: string, view: string): Promise<void> {
  const sql = `SELECT * FROM ${qualifiedName('duckdb', { schema: 'main', name: view })}`;
  await exportQuery(ctx, { connectionId, sql, bound: { sql, params: [] }, title: view, baseName: `${view}_export` });
}

/**
 * "Query with DuckDB" in the Explorer: a SQL editor with a query on the file, ready to run. The user
 * asked for DuckDB here, so connecting may offer to download it.
 */
export async function queryWithDuckDb(ctx: FeatureContext, uri: unknown): Promise<void> {
  const file = uri instanceof vscode.Uri ? uri : undefined;
  if (file?.scheme !== 'file' || !dataFileFormat(file.fsPath)) {
    void vscode.window.showInformationMessage('Choose a .parquet, .csv, .tsv, .json, .jsonl or .ndjson file in the Explorer to query it with DuckDB.');
    return;
  }
  const { config, created } = await connectionForFile(ctx.store, { dialect: 'duckdb', path: file.fsPath });
  try {
    await ctx.manager.adapter(config.id);
  } catch (error) {
    // Do not leave a connection behind for a file that cannot be read, or without DuckDB.
    if (created) await ctx.store.remove(config.id);
    throw error;
  }
  if (created) ctx.refreshExplorer();
  const table = { schema: 'main', name: viewNameFor(config.filePath) };
  await vscode.commands.executeCommand('dataStudio.newQuery', { connectionId: config.id, table });
}
