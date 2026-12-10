/** Turns the tree node a DDL command was run on into a validated target. Pure, unit-tested. */

export interface DdlScope {
  readonly connectionId: string;
  readonly database?: string;
}

export type RelationKind = 'table' | 'view' | 'materializedView' | 'foreignTable';
export type ObjectKind = 'routine' | 'sequence' | 'type' | 'index' | 'trigger' | 'constraint' | 'foreignKey';

export type DdlTarget =
  | { readonly kind: 'relation'; readonly scope: DdlScope; readonly schema: string; readonly name: string; readonly relation: RelationKind }
  | {
      readonly kind: 'object';
      readonly scope: DdlScope;
      readonly object: ObjectKind;
      readonly schema: string;
      readonly name: string;
      readonly table?: string;
      readonly signature?: string;
      readonly routineKind?: string;
    };

const RELATION_KINDS: readonly RelationKind[] = ['table', 'view', 'materializedView', 'foreignTable'];
const OBJECT_KINDS: readonly ObjectKind[] = ['routine', 'sequence', 'type', 'index', 'trigger', 'constraint', 'foreignKey'];
const TABLE_LEVEL: ReadonlySet<ObjectKind> = new Set(['index', 'trigger', 'constraint', 'foreignKey']);

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const optional = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function parseScope(value: unknown): DdlScope | undefined {
  const scope = record(value);
  if (!nonEmpty(scope?.connectionId)) return undefined;
  return nonEmpty(scope.database) ? { connectionId: scope.connectionId, database: scope.database } : { connectionId: scope.connectionId };
}

function parseRelation(node: Record<string, unknown>): DdlTarget | undefined {
  const scope = parseScope(node.scope);
  const table = record(node.table);
  const kind = RELATION_KINDS.find((k) => k === node.kind) ?? 'table';
  if (!scope || !nonEmpty(table?.schema) || !nonEmpty(table.name)) return undefined;
  return { kind: 'relation', scope, schema: table.schema, name: table.name, relation: kind };
}

function parseObject(node: Record<string, unknown>): DdlTarget | undefined {
  const object = record(node.object);
  const kind = OBJECT_KINDS.find((k) => k === object?.kind);
  const scope = parseScope(object?.scope);
  if (!object || !kind || !scope || !nonEmpty(object.schema) || !nonEmpty(object.name)) return undefined;
  const table = optional(object.table);
  if (TABLE_LEVEL.has(kind) && !nonEmpty(table)) return undefined;
  return {
    kind: 'object',
    scope,
    object: kind,
    schema: object.schema,
    name: object.name,
    ...(table ? { table } : {}),
    ...(typeof object.signature === 'string' ? { signature: object.signature } : {}),
    ...(typeof object.routineKind === 'string' ? { routineKind: object.routineKind } : {}),
  };
}

/** A table/view node or an object leaf; undefined for anything else. */
export function parseDdlTarget(arg: unknown): DdlTarget | undefined {
  const node = record(arg);
  if (node?.type === 'table') return parseRelation(node);
  if (node?.type === 'leaf') return parseObject(node);
  return undefined;
}

/** Name shown in messages and editor headers. */
export function describeTarget(target: DdlTarget): string {
  const base = `${target.schema}.${target.name}`;
  return target.kind === 'object' && target.object === 'routine' ? `${base}${target.signature ?? ''}` : base;
}
