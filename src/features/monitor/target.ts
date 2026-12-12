import * as vscode from 'vscode';
import type { FeatureContext } from '../context';

/** Connection (and PostgreSQL database) an admin command acts on. */
export interface AdminTarget {
  readonly connectionId: string;
  /** PostgreSQL database; undefined means the connection's default. */
  readonly database?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/** Reads a Connections tree node (connection, database or schema) without trusting its shape. */
export function targetFromNode(node: unknown): AdminTarget | undefined {
  if (typeof node !== 'object' || node === null) return undefined;
  const record = node as Record<string, unknown>;
  if (record.type === 'connection') {
    const id = str((record.config as Record<string, unknown> | undefined)?.id);
    return id ? { connectionId: id } : undefined;
  }
  const scope = record.scope as Record<string, unknown> | undefined;
  const id = str(scope?.connectionId);
  if (!id) return undefined;
  if (record.type === 'database') {
    return { connectionId: id, database: str(record.name) };
  }
  return { connectionId: id, database: str(scope?.database) };
}

/** Tells the user that DuckDB has no such feature. True when the target is a DuckDB connection. */
export function refuseDuckDb(ctx: FeatureContext, target: AdminTarget, message: string): boolean {
  if (ctx.manager.config(target.connectionId).dialect !== 'duckdb') return false;
  void vscode.window.showInformationMessage(message);
  return true;
}

/** The node's target, or a quick pick of saved connections when run from the command palette. */
export async function resolveTarget(ctx: FeatureContext, node: unknown, placeHolder: string): Promise<AdminTarget | undefined> {
  const fromNode = targetFromNode(node);
  if (fromNode) return fromNode;
  // DuckDB has nothing to monitor and no dump tool; only SQLite's file copy and servers do.
  const connections = ctx.store.list().filter((c) => c.dialect !== 'duckdb');
  if (connections.length === 0) {
    void vscode.window.showInformationMessage('Data Studio: add a connection first.');
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(
    connections.map((c) => ({ label: c.name, description: c.dialect, id: c.id })),
    { placeHolder },
  );
  return picked ? { connectionId: picked.id } : undefined;
}
