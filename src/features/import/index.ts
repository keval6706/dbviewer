import * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { ImportPanel, type ImportTarget } from './panel';
import { pickImportTarget } from './pickTarget';

/** DuckDB has no savepoints, which the import needs to skip bad rows, and reads these files itself. */
const NO_DUCKDB_IMPORT =
  "Import Data is not available for DuckDB, which reads files directly: run INSERT INTO your_table SELECT * FROM 'file.csv' (or a .parquet or .json file) in a SQL editor.";

interface TableNodeArg {
  readonly type?: unknown;
  readonly scope?: { readonly connectionId?: unknown; readonly database?: unknown };
  readonly table?: { readonly schema?: unknown; readonly name?: unknown };
}

/** The table tree node a command was run on, if it is one. */
function targetFromNode(node: unknown): ImportTarget | undefined {
  const n = node as TableNodeArg | undefined;
  if (n?.type !== 'table' || typeof n.scope?.connectionId !== 'string') return undefined;
  if (typeof n.table?.schema !== 'string' || typeof n.table.name !== 'string') return undefined;
  return {
    connectionId: n.scope.connectionId,
    database: typeof n.scope.database === 'string' ? n.scope.database : undefined,
    table: { schema: n.table.schema, name: n.table.name },
  };
}

/** "Import Data…": on a table in the Connections tree, or from the command palette. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.importData', async (node?: unknown) => {
      const target = targetFromNode(node) ?? (await pickImportTarget(ctx));
      if (!target) return;
      if (ctx.manager.config(target.connectionId).dialect === 'duckdb') {
        void vscode.window.showInformationMessage(NO_DUCKDB_IMPORT);
        return;
      }
      ImportPanel.show(ctx, target);
    }),
  ];
}
