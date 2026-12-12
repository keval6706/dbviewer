/** Rename and drop indexes, constraints, foreign keys, triggers, sequences, routines and types. */
import { DIALECT_NAME, isFileDialect } from '../../shared/dialects';
import { pgIsDomain } from './catalog';
import { runPlan, writableConfig, type ObjectDeps } from './execute';
import { askCascade, askName } from './prompts';
import { buildDropObject, buildRenameObject, canDropObject, canRenameObject, LEAF_LABEL, offersCascade, type LeafObject } from './sqlObject';
import type { ObjectTarget } from './target';

type Leaf = Extract<ObjectTarget, { kind: 'leaf' }>;

function describe(object: LeafObject): string {
  const where = object.table ? ` on ${object.table}` : '';
  return `${LEAF_LABEL[object.kind]} ${object.name}${object.kind === 'routine' ? (object.signature ?? '') : ''}${where}`;
}

/** Adds what the tree does not know: whether a PostgreSQL type is a domain. */
async function resolve(deps: ObjectDeps, target: Leaf): Promise<LeafObject> {
  const { object } = target;
  if (object.kind !== 'type' || deps.manager.config(target.scope.connectionId).dialect !== 'postgres') return object;
  const adapter = await deps.manager.adapter(target.scope.connectionId, target.scope.database);
  return { ...object, isDomain: await pgIsDomain(adapter, object.schema, object.name) };
}

export async function renameLeaf(deps: ObjectDeps, target: Leaf): Promise<void> {
  const config = writableConfig(deps, target.scope, `rename a ${LEAF_LABEL[target.object.kind]}`);
  if (!config) return;
  if (!canRenameObject(config.dialect, target.object.kind)) {
    deps.ui.info(`${DIALECT_NAME[config.dialect]} cannot rename a ${LEAF_LABEL[target.object.kind]} directly.`);
    return;
  }
  const object = await resolve(deps, target);
  const newName = await askName(deps.ui, config.dialect, { title: `Rename ${describe(object)}`, prompt: 'New name', value: object.name, current: object.name });
  if (!newName) return;
  await runPlan(deps, target.scope, {
    title: `Rename ${describe(object)} to ${newName}`,
    action: 'Rename',
    statements: [buildRenameObject(config.dialect, object, newName)],
    destructive: false,
    success: `Renamed ${LEAF_LABEL[object.kind]} ${object.name} to ${newName}.`,
  });
}

export async function dropLeaf(deps: ObjectDeps, target: Leaf): Promise<void> {
  const config = writableConfig(deps, target.scope, `drop a ${LEAF_LABEL[target.object.kind]}`);
  if (!config) return;
  if (!canDropObject(config.dialect, target.object.kind)) {
    const hint = isFileDialect(config.dialect) ? ` ${DIALECT_NAME[config.dialect]} can only change table constraints by recreating the table.` : '';
    deps.ui.info(`${DIALECT_NAME[config.dialect]} cannot drop a ${LEAF_LABEL[target.object.kind]} directly.${hint}`);
    return;
  }
  const object = await resolve(deps, target);
  const label = LEAF_LABEL[object.kind];
  const cascade = offersCascade(config.dialect, object.kind) ? await askCascade(deps.ui, `Drop ${describe(object)}`, label) : false;
  if (cascade === undefined) return;
  await runPlan(deps, target.scope, {
    title: `Drop ${describe(object)}`,
    action: 'Drop',
    statements: [buildDropObject(config.dialect, object, { cascade })],
    destructive: true,
    confirmName: object.name,
    success: `Dropped ${label} ${object.name}.`,
  });
}
