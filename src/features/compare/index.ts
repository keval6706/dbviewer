/** Compare Data: compares the rows of two tables and generates a sync script for the target. */
import type * as vscode from 'vscode';
import type { TableSelection } from '../../shared/compareProtocol';
import type { FeatureContext } from '../context';
import { ComparePanel } from './panel';

/** A table node from the Connections tree, if that is what the command was invoked on. */
export function presetFromNode(arg: unknown): TableSelection | null {
  if (typeof arg !== 'object' || arg === null) return null;
  const node = arg as { type?: unknown; scope?: { connectionId?: unknown; database?: unknown }; table?: { schema?: unknown; name?: unknown } };
  if (node.type !== 'table' || typeof node.scope?.connectionId !== 'string') return null;
  if (typeof node.table?.schema !== 'string' || typeof node.table.name !== 'string') return null;
  return {
    connectionId: node.scope.connectionId,
    database: typeof node.scope.database === 'string' ? node.scope.database : null,
    schema: node.table.schema,
    table: node.table.name,
  };
}

export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [
    ctx.command('dataStudio.compareData', (node?: unknown) => {
      ComparePanel.show(ctx, presetFromNode(node));
    }),
  ];
}
