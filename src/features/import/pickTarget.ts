import * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { effectiveDatabase } from '../../connections/manager';
import type { ImportTarget } from './panel';

/** Asks for connection, database (PostgreSQL) and table, for the command palette. Undefined when cancelled. */
export async function pickImportTarget(ctx: FeatureContext): Promise<ImportTarget | undefined> {
  const connections = ctx.store.list().filter((c) => !c.readOnly && c.dialect !== 'duckdb');
  if (connections.length === 0) {
    void vscode.window.showWarningMessage('Add a database connection that is not read-only first.');
    return undefined;
  }
  const connection = await vscode.window.showQuickPick(
    connections.map((c) => ({ label: c.name, description: c.dialect, id: c.id })),
    { placeHolder: 'Import data into which connection?' },
  );
  if (!connection) return undefined;
  const config = ctx.manager.config(connection.id);
  let database: string | undefined;
  if (config.dialect === 'postgres') {
    const fallback = effectiveDatabase(config);
    const names = await (await ctx.manager.adapter(connection.id)).listDatabases().catch(() => [fallback]);
    const picked = names.length > 1
      ? await vscode.window.showQuickPick(names.map((label) => ({ label, description: label === fallback ? 'default' : undefined })), { placeHolder: 'Which database?' })
      : { label: names[0] ?? fallback };
    if (!picked) return undefined;
    database = picked.label;
  }
  const adapter = await ctx.manager.adapter(connection.id, database);
  const schemas = await adapter.listSchemas();
  const tables = (await Promise.all(schemas.map((schema) => adapter.listTables(schema)))).flat().filter((t) => t.kind === 'table');
  if (tables.length === 0) {
    void vscode.window.showWarningMessage(`${config.name} has no tables to import into.`);
    return undefined;
  }
  const table = await vscode.window.showQuickPick(
    tables.map((t) => ({ label: t.name, description: schemas.length > 1 ? t.schema : undefined, table: { schema: t.schema, name: t.name } })),
    { placeHolder: 'Import into which table?', matchOnDescription: true },
  );
  return table ? { connectionId: connection.id, database, table: table.table } : undefined;
}
