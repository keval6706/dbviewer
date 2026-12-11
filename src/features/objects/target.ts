/** Turns the Connections tree node a command was run on into a validated target. Pure, unit-tested. */
import type { TableKind } from '../../adapters/types';
import type { TableRef } from '../../shared/types';
import type { LeafKind, LeafObject } from './sqlObject';

export interface ObjectScope {
  readonly connectionId: string;
  /** PostgreSQL database; undefined means the connection's default. */
  readonly database?: string;
}

export type ObjectTarget =
  | { readonly kind: 'connection'; readonly scope: ObjectScope }
  | { readonly kind: 'database'; readonly scope: ObjectScope; readonly name: string }
  | { readonly kind: 'schema'; readonly scope: ObjectScope; readonly schema: string }
  | { readonly kind: 'relation'; readonly scope: ObjectScope; readonly table: TableRef; readonly relation: TableKind }
  | { readonly kind: 'column'; readonly scope: ObjectScope; readonly table: TableRef; readonly name: string }
  | { readonly kind: 'leaf'; readonly scope: ObjectScope; readonly object: LeafObject };

const RELATION_KINDS: readonly TableKind[] = ['table', 'view', 'materializedView', 'foreignTable'];
const LEAF_KINDS: readonly LeafKind[] = ['index', 'constraint', 'foreignKey', 'trigger', 'sequence', 'routine', 'type'];
const TABLE_LEVEL: ReadonlySet<string> = new Set(['index', 'constraint', 'foreignKey', 'trigger', 'column']);

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function parseScope(value: unknown): ObjectScope | undefined {
  const scope = record(value);
  if (!nonEmpty(scope?.connectionId)) return undefined;
  return nonEmpty(scope.database) ? { connectionId: scope.connectionId, database: scope.database } : { connectionId: scope.connectionId };
}

function parseLeaf(node: Record<string, unknown>): ObjectTarget | undefined {
  const object = record(node.object);
  const scope = parseScope(object?.scope);
  if (!object || !scope || !nonEmpty(object.schema) || !nonEmpty(object.name) || !nonEmpty(object.kind)) return undefined;
  const table = nonEmpty(object.table) ? object.table : undefined;
  if (TABLE_LEVEL.has(object.kind) && !table) return undefined;
  if (object.kind === 'column' && table) {
    return { kind: 'column', scope, table: { schema: object.schema, name: table }, name: object.name };
  }
  const kind = LEAF_KINDS.find((k) => k === object.kind);
  if (!kind) return undefined;
  const leaf: LeafObject = {
    kind,
    schema: object.schema,
    name: object.name,
    ...(table ? { table } : {}),
    ...(typeof object.signature === 'string' ? { signature: object.signature } : {}),
    ...(typeof object.routineKind === 'string' ? { routineKind: object.routineKind } : {}),
  };
  return { kind: 'leaf', scope, object: leaf };
}

/** The target of a tree node, or undefined when the node is not something object commands work on. */
export function parseObjectTarget(arg: unknown): ObjectTarget | undefined {
  const node = record(arg);
  switch (node?.type) {
    case 'connection': {
      const config = record(node.config);
      return nonEmpty(config?.id) ? { kind: 'connection', scope: { connectionId: config.id } } : undefined;
    }
    case 'database': {
      const scope = parseScope(node.scope);
      return scope && nonEmpty(node.name) ? { kind: 'database', scope, name: node.name } : undefined;
    }
    case 'schema': {
      const scope = parseScope(node.scope);
      return scope && nonEmpty(node.schema) ? { kind: 'schema', scope, schema: node.schema } : undefined;
    }
    case 'table': {
      const scope = parseScope(node.scope);
      const table = record(node.table);
      if (!scope || !nonEmpty(table?.schema) || !nonEmpty(table.name)) return undefined;
      const relation = RELATION_KINDS.find((k) => k === node.kind) ?? 'table';
      return { kind: 'relation', scope, table: { schema: table.schema, name: table.name }, relation };
    }
    case 'leaf':
      return parseLeaf(node);
    default:
      return undefined;
  }
}

/** The table a target belongs to, for table-level commands run on a table, column or index. */
export function tableOfTarget(target: ObjectTarget): TableRef | undefined {
  if (target.kind === 'relation' || target.kind === 'column') return target.table;
  if (target.kind === 'leaf' && target.object.table) return { schema: target.object.schema, name: target.object.table };
  return undefined;
}
