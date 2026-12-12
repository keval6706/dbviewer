/** New, rename, drop, empty, duplicate and refresh for tables, views and materialized views. */
import type { DatabaseAdapter } from '../../adapters/types';
import { hasMainSchema } from '../../shared/dialects';
import type { Dialect, TableRef } from '../../shared/types';
import { catalogCreateSql, insertableColumns, pgIdentityColumns, renameProblem, sqliteHasSequence } from './catalog';
import { runPlan, writableConfig, type ObjectDeps } from './execute';
import { askCascade, askName, askYesNo } from './prompts';
import { buildDropRelation, buildDuplicateTable, buildRefreshMaterializedView, buildRenameRelation, buildTruncate, KIND_LABEL, type TruncateOptions } from './sqlRelation';
import { offersCascade } from './sqlObject';
import type { ObjectScope, ObjectTarget } from './target';
import { newTableTemplate } from './template';

type Relation = Extract<ObjectTarget, { kind: 'relation' }>;

function display(dialect: Dialect, table: TableRef): string {
  return hasMainSchema(dialect) && table.schema === 'main' ? table.name : `${table.schema}.${table.name}`;
}

async function adapterFor(deps: ObjectDeps, scope: ObjectScope): Promise<DatabaseAdapter> {
  return deps.manager.adapter(scope.connectionId, scope.database);
}

/** The schema a new table goes into: the node's own, or one picked from the database. */
async function schemaFor(deps: ObjectDeps, target: ObjectTarget, dialect: Dialect): Promise<{ scope: ObjectScope; schema: string } | undefined> {
  if (target.kind === 'schema') return { scope: target.scope, schema: target.schema };
  if (target.kind === 'relation' || target.kind === 'column') return { scope: target.scope, schema: target.table.schema };
  const scope = target.kind === 'database' ? { ...target.scope, database: target.name } : target.scope;
  if (dialect === 'sqlite') return { scope, schema: 'main' };
  const schemas = await (await adapterFor(deps, scope)).listSchemas();
  if (dialect === 'duckdb' && schemas.length === 1) return { scope, schema: schemas[0] };
  const preferred = dialect === 'postgres' ? 'public' : dialect === 'duckdb' ? 'main' : deps.manager.config(scope.connectionId).database;
  const items = [...schemas].sort((a, b) => Number(b === preferred) - Number(a === preferred)).map((label) => ({ label }));
  const picked = await deps.ui.pick(items, { title: 'New Table', placeHolder: dialect === 'mysql' ? 'Create the table in which database?' : 'Create the table in which schema?' });
  return picked ? { scope, schema: picked.label } : undefined;
}

/** Opens a CREATE TABLE template in a SQL editor bound to the node's connection; nothing runs until the user runs it. */
export async function newTable(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const config = writableConfig(deps, target.scope, 'create a table');
  if (!config) return;
  const place = await schemaFor(deps, target, config.dialect);
  if (!place) return;
  const name = await askName(deps.ui, config.dialect, { title: 'New Table', prompt: `Name of the new table in ${place.schema}`, value: 'new_table', use: 'table' });
  if (!name) return;
  await deps.openEditor(place.scope, newTableTemplate(config.dialect, { schema: place.schema, name }));
}

export async function renameRelation(deps: ObjectDeps, target: Relation): Promise<void> {
  const config = writableConfig(deps, target.scope, `rename a ${KIND_LABEL[target.relation]}`);
  if (!config) return;
  const { table } = target;
  const label = KIND_LABEL[target.relation];
  const problem = await renameProblem(await adapterFor(deps, target.scope), table);
  if (problem) {
    deps.ui.info(problem);
    return;
  }
  const newName = await askName(deps.ui, config.dialect, { title: `Rename ${label} ${table.name}`, prompt: 'New name', value: table.name, current: table.name, use: 'table' });
  if (!newName) return;
  await runPlan(
    deps,
    target.scope,
    {
      title: `Rename ${label} ${display(config.dialect, table)} to ${newName}`,
      action: 'Rename',
      statements: [buildRenameRelation(config.dialect, target.relation, table, newName)],
      destructive: false,
      notes: ['Queries, views and code that use the old name stop working.'],
      success: `Renamed ${label} ${table.name} to ${newName}.`,
    },
    { ...target.scope, schema: table.schema, table: table.name },
  );
}

export async function dropRelation(deps: ObjectDeps, target: Relation): Promise<void> {
  const config = writableConfig(deps, target.scope, `drop a ${KIND_LABEL[target.relation]}`);
  if (!config) return;
  const { table } = target;
  const label = KIND_LABEL[target.relation];
  const cascade = offersCascade(config.dialect, 'relation') ? await askCascade(deps.ui, `Drop ${label} ${table.name}`, label) : false;
  if (cascade === undefined) return;
  await runPlan(
    deps,
    target.scope,
    {
      title: `Drop ${label} ${display(config.dialect, table)}`,
      action: 'Drop',
      statements: [buildDropRelation(config.dialect, target.relation, table, { cascade })],
      destructive: true,
      confirmName: table.name,
      notes: [target.relation === 'table' ? 'The table and all its rows are deleted.' : '', cascade ? 'Objects that depend on it are dropped too.' : ''].filter(Boolean),
      success: `Dropped ${label} ${table.name}.`,
    },
    { ...target.scope, schema: table.schema, table: table.name },
  );
}

async function truncateOptions(deps: ObjectDeps, dialect: Dialect, target: Relation): Promise<TruncateOptions | undefined> {
  const title = `Empty table ${target.table.name}`;
  if (dialect === 'postgres') {
    const picked = await deps.ui.pickMany(
      [
        { label: 'Restart identity', description: 'RESTART IDENTITY', detail: 'Reset sequences owned by the table, so new ids start again at 1.', key: 'restart' },
        { label: 'Also empty tables that reference it', description: 'CASCADE', detail: 'Tables with foreign keys to this one are emptied too.', key: 'cascade' },
      ],
      { title, placeHolder: 'Options (pick none for a plain TRUNCATE), then press Enter' },
    );
    return picked ? { restartIdentity: picked.some((p) => p.key === 'restart'), cascade: picked.some((p) => p.key === 'cascade') } : undefined;
  }
  if (dialect === 'sqlite' && (await sqliteHasSequence(await adapterFor(deps, target.scope), target.table))) {
    const reset = await askYesNo(deps.ui, title, 'Reset the AUTOINCREMENT counter?', 'Delete all rows and reset the counter', 'Delete all rows, keep the counter');
    return reset === undefined ? undefined : { resetSequence: reset };
  }
  return {};
}

export async function truncateTable(deps: ObjectDeps, target: Relation): Promise<void> {
  if (target.relation !== 'table') {
    deps.ui.info(`Only tables can be emptied; ${target.table.name} is a ${KIND_LABEL[target.relation]}.`);
    return;
  }
  const config = writableConfig(deps, target.scope, 'empty a table');
  if (!config) return;
  const options = await truncateOptions(deps, config.dialect, target);
  if (!options) return;
  await runPlan(deps, target.scope, {
    title: `Delete every row of ${display(config.dialect, target.table)}`,
    action: config.dialect === 'sqlite' ? 'Delete All Rows' : 'Truncate',
    statements: buildTruncate(config.dialect, target.table, options),
    destructive: true,
    confirmName: target.table.name,
    transactional: true,
    notes: config.dialect === 'sqlite' ? ['SQLite has no TRUNCATE; this uses DELETE FROM.'] : [],
    success: `Emptied ${target.table.name}.`,
  });
}

const DUPLICATE_NOTES: Readonly<Record<Dialect, string>> = {
  postgres: 'Copies columns, defaults, identity, CHECK and NOT NULL constraints, indexes and comments (LIKE … INCLUDING ALL). Foreign keys and triggers are not copied; serial columns keep using the original sequence.',
  mysql: 'Copies columns, indexes and CHECK constraints (CREATE TABLE … LIKE). Foreign keys and triggers are not copied.',
  sqlite: 'Copies the original CREATE TABLE statement, so columns and table constraints (foreign keys included) are kept. Separate indexes and triggers are not copied.',
  duckdb: 'Copies the CREATE TABLE statement, so columns and table constraints (foreign keys included) are kept. Separate indexes and comments are not copied, and defaults that use a sequence keep using the same one.',
};

export async function duplicateTable(deps: ObjectDeps, target: Relation): Promise<void> {
  if (target.relation !== 'table') {
    deps.ui.info(`Only tables can be duplicated; ${target.table.name} is a ${KIND_LABEL[target.relation]}.`);
    return;
  }
  const config = writableConfig(deps, target.scope, 'duplicate a table');
  if (!config) return;
  const { table } = target;
  const newName = await askName(deps.ui, config.dialect, { title: `Duplicate table ${table.name}`, prompt: 'Name of the copy', value: `${table.name}_copy`, current: table.name, use: 'table' });
  if (!newName) return;
  const withData = await askYesNo(deps.ui, `Duplicate table ${table.name}`, 'Copy the rows too?', 'Structure and data', 'Structure only');
  if (withData === undefined) return;
  const adapter = await adapterFor(deps, target.scope);
  const statements = buildDuplicateTable(config.dialect, table, {
    newName,
    withData,
    columns: withData ? await insertableColumns(adapter, table) : undefined,
    identityColumns: withData && config.dialect === 'postgres' ? await pgIdentityColumns(adapter, table) : undefined,
    createSql: await catalogCreateSql(adapter, table),
  });
  await runPlan(deps, target.scope, {
    title: `Copy ${display(config.dialect, table)} to ${newName}${withData ? ' with its rows' : ''}`,
    action: 'Duplicate',
    statements,
    destructive: false,
    transactional: true,
    notes: [DUPLICATE_NOTES[config.dialect], ...(config.dialect === 'mysql' ? ['MySQL commits CREATE TABLE at once, so a failed copy can leave the new, empty table behind.'] : [])],
    success: `Created ${newName} from ${table.name}.`,
  });
}

export async function refreshMaterializedView(deps: ObjectDeps, target: Relation): Promise<void> {
  if (target.relation !== 'materializedView') {
    deps.ui.info(`${target.table.name} is not a materialized view.`);
    return;
  }
  const config = writableConfig(deps, target.scope, 'refresh a materialized view');
  if (!config) return;
  const concurrently = await askYesNo(
    deps.ui,
    `Refresh ${target.table.name}`,
    'CONCURRENTLY keeps the view readable while it refreshes, but needs a unique index on it',
    'Refresh concurrently (CONCURRENTLY)',
    'Refresh (blocks reads while it runs)',
  );
  if (concurrently === undefined) return;
  await runPlan(deps, target.scope, {
    title: `Refresh materialized view ${target.table.schema}.${target.table.name}`,
    action: 'Refresh',
    statements: [buildRefreshMaterializedView(config.dialect, target.table, concurrently)],
    destructive: false,
    notes: concurrently ? ['CONCURRENTLY fails unless the view has a unique index (without a WHERE clause) on plain columns.'] : [],
    success: `Refreshed ${target.table.name}.`,
  });
}
