/** SQL names of explorer nodes, for Copy Name and for dragging nodes into an editor. Pure: no vscode imports. */
import type { Dialect } from '../shared/types';
import { qualifiedNameIfNeeded, quoteIdentIfNeeded } from '../sql/identifiers';
import type { ExplorerNode, ObjectRef } from './explorer';

/** Objects addressed as schema.name; the rest (columns, indexes, …) are named on their own. */
const SCHEMA_QUALIFIED: ReadonlySet<ObjectRef['kind']> = new Set(['routine', 'sequence', 'type']);

/** The connection a node belongs to, if it belongs to one. */
export function nodeConnectionId(node: ExplorerNode): string | undefined {
  switch (node.type) {
    case 'connection':
      return node.config.id;
    case 'database':
    case 'schema':
    case 'table':
      return node.scope.connectionId;
    case 'shortcuts':
      return node.connectionId;
    case 'leaf':
      return node.object?.scope.connectionId;
    default:
      return undefined;
  }
}

/**
 * The node's name as it would be written in SQL, quoted only where needed:
 * tables, views, routines, sequences and types as schema.name; columns, indexes and the like by name.
 * Undefined for nodes that are not database objects.
 */
export function nodeSqlName(node: ExplorerNode, dialect: Dialect): string | undefined {
  switch (node.type) {
    case 'database':
      return quoteIdentIfNeeded(dialect, node.name);
    case 'schema':
      return quoteIdentIfNeeded(dialect, node.schema);
    case 'table':
      return qualifiedNameIfNeeded(dialect, node.table.schema, node.table.name);
    case 'leaf': {
      const object = node.object;
      if (!object) return undefined;
      return SCHEMA_QUALIFIED.has(object.kind)
        ? qualifiedNameIfNeeded(dialect, object.schema, object.name)
        : quoteIdentIfNeeded(dialect, object.name);
    }
    default:
      return undefined;
  }
}

/** Text for Copy Name: the SQL name when there is one, otherwise what the tree shows. */
export function copyText(node: ExplorerNode, dialect: Dialect | undefined): string | undefined {
  const sqlName = dialect ? nodeSqlName(node, dialect) : undefined;
  if (sqlName) return sqlName;
  switch (node.type) {
    case 'connection':
      return node.config.name;
    case 'leaf':
      return node.label;
    default:
      return undefined;
  }
}
