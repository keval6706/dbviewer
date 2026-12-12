/** Create, rename and drop PostgreSQL and DuckDB schemas (DuckDB cannot rename them). */
import { runPlan, writableConfig, type ObjectDeps } from './execute';
import { askCascade, askName } from './prompts';
import { buildCreateSchema, buildDropSchema, buildRenameSchema } from './sqlDatabase';
import type { ObjectTarget } from './target';

/** On a database node the schema goes into that database; on a schema node into the same database. */
export async function createSchema(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const config = writableConfig(deps, target.scope, 'create a schema');
  if (!config) return;
  if (config.dialect !== 'postgres' && config.dialect !== 'duckdb') {
    deps.ui.info(config.dialect === 'mysql' ? 'In MySQL a schema is a database: use Create Database.' : 'SQLite has no schemas.');
    return;
  }
  const scope = target.kind === 'database' ? { ...target.scope, database: target.name } : target.scope;
  const name = await askName(deps.ui, config.dialect, { title: 'Create Schema', prompt: 'Name of the new schema', use: 'schema' });
  if (!name) return;
  await runPlan(deps, scope, {
    title: `Create schema ${name}`,
    action: 'Create',
    statements: [buildCreateSchema(config.dialect, name)],
    destructive: false,
    success: `Created schema ${name}.`,
  });
}

export async function renameSchema(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  if (target.kind !== 'schema') return;
  const config = writableConfig(deps, target.scope, 'rename a schema');
  if (!config) return;
  if (config.dialect === 'duckdb') {
    deps.ui.info('DuckDB cannot rename a schema. Create a new one and move the tables there.');
    return;
  }
  const name = target.schema;
  const newName = await askName(deps.ui, config.dialect, { title: `Rename Schema ${name}`, prompt: 'New name', value: name, current: name, use: 'schema' });
  if (!newName) return;
  await runPlan(
    deps,
    target.scope,
    {
      title: `Rename schema ${name} to ${newName}`,
      action: 'Rename',
      statements: [buildRenameSchema(config.dialect, name, newName)],
      destructive: false,
      success: `Renamed schema ${name} to ${newName}.`,
    },
    { ...target.scope, schema: name },
  );
}

export async function dropSchema(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  if (target.kind !== 'schema') return;
  const config = writableConfig(deps, target.scope, 'drop a schema');
  if (!config) return;
  const name = target.schema;
  const cascade = await askCascade(deps.ui, `Drop Schema ${name}`, 'schema', {
    restrict: 'Drop only if empty',
    cascade: 'Drop with everything in it',
  });
  if (cascade === undefined) return;
  await runPlan(
    deps,
    target.scope,
    {
      title: `Drop schema ${name}${cascade ? ' and everything in it' : ''}`,
      action: 'Drop',
      statements: [buildDropSchema(config.dialect, name, { cascade })],
      destructive: true,
      confirmName: name,
      notes: [cascade ? 'Every table, view, function and other object in the schema is dropped with it.' : 'The drop fails unless the schema is empty.'],
      success: `Dropped schema ${name}.`,
    },
    { ...target.scope, schema: name },
  );
}
