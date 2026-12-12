/** Add, rename and drop columns; create indexes. */
import { hasMainSchema } from '../../shared/dialects';
import type { Dialect, TableRef } from '../../shared/types';
import { runPlan, writableConfig, type ObjectDeps } from './execute';
import { suggestIndexName, validateSqlFragment } from './names';
import { askCascade, askName, askYesNo } from './prompts';
import { buildAddColumn, buildCreateIndex, buildDropColumn, buildRenameColumn, COMMON_TYPES } from './sqlColumn';
import { tableOfTarget, type ObjectTarget } from './target';

type Column = Extract<ObjectTarget, { kind: 'column' }>;

function display(dialect: Dialect, table: TableRef): string {
  return hasMainSchema(dialect) && table.schema === 'main' ? table.name : `${table.schema}.${table.name}`;
}

function requireTable(deps: ObjectDeps, target: ObjectTarget): TableRef | undefined {
  const table = tableOfTarget(target);
  if (!table) {
    deps.ui.error('Run this command on a table, column or index in the Connections view.');
    return undefined;
  }
  if (target.kind === 'relation' && target.relation !== 'table') {
    deps.ui.info(`${table.name} is not a table.`);
    return undefined;
  }
  return table;
}

async function askType(deps: ObjectDeps, dialect: Dialect, title: string): Promise<string | undefined> {
  const other = 'Other type…';
  const picked = await deps.ui.pick([...COMMON_TYPES[dialect].map((label) => ({ label })), { label: other, description: 'type it yourself' }], {
    title,
    placeHolder: 'Column type',
  });
  if (!picked) return undefined;
  if (picked.label !== other) return picked.label;
  return deps.ui.input({ title, prompt: 'Column type, e.g. varchar(100) or numeric(10,2)', validate: (value) => validateSqlFragment(dialect, value, 'type') });
}

export async function addColumn(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const table = requireTable(deps, target);
  const config = table && writableConfig(deps, target.scope, 'add a column');
  if (!table || !config) return;
  const title = `Add Column to ${table.name}`;
  const name = await askName(deps.ui, config.dialect, { title, prompt: 'Column name' });
  if (!name) return;
  const type = await askType(deps, config.dialect, title);
  if (!type) return;
  const nullable = await askYesNo(deps.ui, title, 'May the column be empty (NULL)?', 'Allow NULL', 'NOT NULL');
  if (nullable === undefined) return;
  const defaultValue = await deps.ui.input({
    title,
    prompt: `Default value as a SQL expression, e.g. 0, 'text' or ${config.dialect === 'postgres' || config.dialect === 'duckdb' ? 'now()' : 'CURRENT_TIMESTAMP'}. Leave empty for none.`,
    validate: (value) => (value.trim() ? validateSqlFragment(config.dialect, value, 'default value') : undefined),
  });
  if (defaultValue === undefined) return;
  const notes = !nullable && !defaultValue.trim() ? ['A NOT NULL column without a default fails if the table already has rows.'] : [];
  await runPlan(deps, target.scope, {
    title: `Add column ${name} to ${display(config.dialect, table)}`,
    action: 'Add Column',
    statements: [buildAddColumn(config.dialect, table, { name, type, nullable, defaultValue })],
    destructive: false,
    notes,
    success: `Added column ${name} to ${table.name}.`,
  });
}

export async function renameColumn(deps: ObjectDeps, target: Column): Promise<void> {
  const config = writableConfig(deps, target.scope, 'rename a column');
  if (!config) return;
  const { table, name } = target;
  const newName = await askName(deps.ui, config.dialect, { title: `Rename column ${table.name}.${name}`, prompt: 'New name', value: name, current: name });
  if (!newName) return;
  await runPlan(deps, target.scope, {
    title: `Rename column ${display(config.dialect, table)}.${name} to ${newName}`,
    action: 'Rename',
    statements: [buildRenameColumn(config.dialect, table, name, newName)],
    destructive: false,
    notes: ['Queries and code that use the old name stop working.'],
    success: `Renamed column ${name} to ${newName}.`,
  });
}

export async function dropColumn(deps: ObjectDeps, target: Column): Promise<void> {
  const config = writableConfig(deps, target.scope, 'drop a column');
  if (!config) return;
  const { table, name } = target;
  const cascade = config.dialect === 'postgres' ? await askCascade(deps.ui, `Drop column ${table.name}.${name}`, 'column') : false;
  if (cascade === undefined) return;
  await runPlan(deps, target.scope, {
    title: `Drop column ${display(config.dialect, table)}.${name}`,
    action: 'Drop',
    statements: [buildDropColumn(config.dialect, table, name, { cascade })],
    destructive: true,
    confirmName: name,
    notes: [
      'The column and its values in every row are deleted.',
      ...(config.dialect === 'sqlite' ? ['SQLite refuses to drop a column that is indexed, part of a key or used by a view or trigger.'] : []),
      ...(config.dialect === 'duckdb' ? ['DuckDB refuses to drop a column that is indexed or part of a key.'] : []),
    ],
    success: `Dropped column ${name} from ${table.name}.`,
  });
}

export async function createIndex(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const table = requireTable(deps, target);
  const config = table && writableConfig(deps, target.scope, 'create an index');
  if (!table || !config) return;
  const title = `Create Index on ${table.name}`;
  const adapter = await deps.manager.adapter(target.scope.connectionId, target.scope.database);
  const available = await adapter.listColumns(table);
  const picked = await deps.ui.pickMany(
    available.map((c) => ({ label: c.name, description: c.dataType, picked: target.kind === 'column' && c.name === target.name })),
    { title, placeHolder: 'Columns of the index, in the order to index them' },
  );
  if (!picked?.length) return;
  const columns = picked.map((p) => p.label);
  const unique = await askYesNo(deps.ui, title, 'Must the values be unique?', 'Unique index', 'Normal index');
  if (unique === undefined) return;
  const name = await askName(deps.ui, config.dialect, { title, prompt: 'Index name', value: suggestIndexName(config.dialect, table.name, columns, unique) });
  if (!name) return;
  await runPlan(deps, target.scope, {
    title: `Create ${unique ? 'unique ' : ''}index ${name} on ${display(config.dialect, table)}`,
    action: 'Create Index',
    statements: [buildCreateIndex(config.dialect, table, { name, columns, unique })],
    destructive: false,
    notes: ['Building an index on a large table can take a while and blocks writes to it meanwhile.'],
    success: `Created index ${name}.`,
  });
}
