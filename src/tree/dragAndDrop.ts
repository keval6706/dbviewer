import * as vscode from 'vscode';
import type { Dialect } from '../shared/types';
import type { ExplorerNode } from './explorer';
import { nodeConnectionId, nodeSqlName } from './objectNames';

const TEXT = 'text/plain';

/**
 * Lets tables, views, columns, schemas and routines be dragged from the Connections view into an
 * editor, which inserts their SQL names. Nothing can be dropped onto the tree itself.
 */
export class ExplorerDragController implements vscode.TreeDragAndDropController<ExplorerNode> {
  readonly dragMimeTypes: readonly string[] = [TEXT];
  readonly dropMimeTypes: readonly string[] = [];

  /** `dialectOf` returns undefined for connections that no longer exist. */
  constructor(private readonly dialectOf: (connectionId: string) => Dialect | undefined) {}

  /** The text a drag of these nodes inserts, or undefined when none of them has an SQL name. */
  dragText(nodes: readonly ExplorerNode[]): string | undefined {
    const names = nodes.flatMap((node) => {
      const connectionId = nodeConnectionId(node);
      const dialect = connectionId ? this.dialectOf(connectionId) : undefined;
      const name = dialect ? nodeSqlName(node, dialect) : undefined;
      return name ? [name] : [];
    });
    return names.length ? names.join(', ') : undefined;
  }

  handleDrag(source: readonly ExplorerNode[], dataTransfer: vscode.DataTransfer, _token?: vscode.CancellationToken): void {
    const text = this.dragText(source);
    if (text) {
      dataTransfer.set(TEXT, new vscode.DataTransferItem(text));
    }
  }
}
