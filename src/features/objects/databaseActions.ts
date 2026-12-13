/** Create, rename and drop databases (PostgreSQL, MySQL/MariaDB). */
import { effectiveDatabase } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import { DIALECT_NAME, isFileDialect } from '../../shared/dialects';
import { pgOtherSessions, pgServerVersion } from './catalog';
import { runPlan, writableConfig, type ObjectDeps } from './execute';
import { validateName, validateOptionWord } from './names';
import { askName, askOptional } from './prompts';
import { buildCreateDatabase, buildDropDatabase, buildRenameDatabase, type CreateDatabaseOptions } from './sqlDatabase';
import type { ObjectTarget } from './target';
import type { ObjectUi } from './ui';

const PG_FORCE_VERSION = 130000;

/** The database a database-level target names: a PostgreSQL database node or a MySQL schema node. */
function databaseName(target: ObjectTarget): string | undefined {
  if (target.kind === 'database') return target.name;
  if (target.kind === 'schema') return target.schema;
  return undefined;
}

async function pgCreateOptions(ui: ObjectUi, name: string): Promise<CreateDatabaseOptions | undefined> {
  const title = `Create Database ${name}`;
  const mode = await ui.pick(
    [
      { label: 'Create with the server defaults', advanced: false },
      { label: 'Set owner, template and encoding…', advanced: true },
    ],
    { title, placeHolder: 'Options for the new database' },
  );
  if (!mode) return undefined;
  if (!mode.advanced) return { name };
  const owner = await askOptional(ui, title, 'Owner role.', (v) => validateName('postgres', v));
  if (owner === undefined) return undefined;
  const template = await askOptional(ui, title, 'Template database, e.g. template0.', (v) => validateName('postgres', v));
  if (template === undefined) return undefined;
  const encoding = await askOptional(ui, title, 'Encoding, e.g. UTF8 (needs template0 if it differs from template1).', validateOptionWord);
  if (encoding === undefined) return undefined;
  return { name, owner: owner.trim() || undefined, template: template.trim() || undefined, encoding: encoding.trim() || undefined };
}

async function mysqlCreateOptions(ui: ObjectUi, name: string): Promise<CreateDatabaseOptions | undefined> {
  const title = `Create Database ${name}`;
  const mode = await ui.pick(
    [
      { label: 'Create with the server defaults', advanced: false },
      { label: 'Set character set and collation…', advanced: true },
    ],
    { title, placeHolder: 'Options for the new database' },
  );
  if (!mode) return undefined;
  if (!mode.advanced) return { name };
  const charset = await askOptional(ui, title, 'Character set, e.g. utf8mb4.', validateOptionWord, 'utf8mb4');
  if (charset === undefined) return undefined;
  const collation = await askOptional(ui, title, 'Collation, e.g. utf8mb4_0900_ai_ci.', validateOptionWord);
  if (collation === undefined) return undefined;
  return { name, charset: charset.trim() || undefined, collation: collation.trim() || undefined };
}

export async function createDatabase(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const config = writableConfig(deps, target.scope, 'create a database');
  if (!config) return;
  if (isFileDialect(config.dialect)) {
    const name = DIALECT_NAME[config.dialect];
    deps.ui.info(`A ${name} database is a file. Add a new ${name} connection with a new file path to create one.`);
    return;
  }
  const name = await askName(deps.ui, config.dialect, { title: 'Create Database', prompt: 'Name of the new database', use: 'database' });
  if (!name) return;
  const options = config.dialect === 'postgres' ? await pgCreateOptions(deps.ui, name) : await mysqlCreateOptions(deps.ui, name);
  if (!options) return;
  await runPlan(deps, { connectionId: target.scope.connectionId }, {
    title: `Create database ${name}`,
    action: 'Create',
    statements: [buildCreateDatabase(config.dialect, options)],
    destructive: false,
    database: config.dialect === 'postgres' ? effectiveDatabase(config) : undefined,
    success: `Created database ${name}.`,
  });
}

/** PostgreSQL cannot rename or drop the database a session uses; the connection's own database always has one. */
function refuseConnectionDatabase(deps: ObjectDeps, config: ConnectionConfig, name: string, action: string): boolean {
  if (config.dialect !== 'postgres' || name !== effectiveDatabase(config)) return false;
  deps.ui.error(
    `Cannot ${action} "${name}": it is the database this connection ("${config.name}") opens, and PostgreSQL does not allow ` +
      `${action === 'rename' ? 'renaming' : 'dropping'} a database while you are connected to it. Edit the connection to use another database ` +
      '(for example "postgres"), then try again.',
  );
  return true;
}

export async function renameDatabase(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const name = databaseName(target);
  const config = writableConfig(deps, target.scope, 'rename a database');
  if (!config || !name) return;
  if (config.dialect !== 'postgres') {
    deps.ui.info(
      isFileDialect(config.dialect)
        ? `A ${DIALECT_NAME[config.dialect]} database is a file; rename the file instead.`
        : 'MySQL cannot rename a database. Create a new one and move the tables with RENAME TABLE instead.',
    );
    return;
  }
  if (refuseConnectionDatabase(deps, config, name, 'rename')) return;
  const newName = await askName(deps.ui, config.dialect, { title: `Rename Database ${name}`, prompt: 'New name', value: name, current: name, use: 'database' });
  if (!newName) return;
  await runPlan(
    deps,
    { connectionId: target.scope.connectionId },
    {
      title: `Rename database ${name} to ${newName}`,
      action: 'Rename',
      statements: [buildRenameDatabase(config.dialect, name, newName)],
      destructive: false,
      database: effectiveDatabase(config),
      releaseDatabase: name,
      notes: ['Data Studio closes its own sessions to the database first. The rename fails while other sessions are connected to it.'],
      success: `Renamed database ${name} to ${newName}.`,
    },
    { connectionId: target.scope.connectionId, database: name },
  );
}

/** PostgreSQL: when other sessions use the database, offers WITH (FORCE) on 13+. Undefined when cancelled. */
async function askForce(deps: ObjectDeps, config: ConnectionConfig, name: string): Promise<{ force: boolean; note?: string } | undefined> {
  const adapter = await deps.manager.adapter(config.id, effectiveDatabase(config));
  await deps.manager.closeDatabaseSessions(config.id, name);
  const [others, version] = await Promise.all([pgOtherSessions(adapter, name), pgServerVersion(adapter)]);
  if (others === 0) return { force: false };
  const note = `${others} other session(s) are connected to "${name}".`;
  if (version < PG_FORCE_VERSION) {
    return { force: false, note: `${note} The drop fails until they disconnect (WITH (FORCE) needs PostgreSQL 13).` };
  }
  const picked = await deps.ui.pick(
    [
      { label: `Disconnect the ${others} session(s) and drop`, description: 'WITH (FORCE)', force: true },
      { label: 'Drop without disconnecting them', description: 'fails while they are connected', force: false },
    ],
    { title: `Drop Database ${name}`, placeHolder: note },
  );
  return picked ? { force: picked.force, note } : undefined;
}

export async function dropDatabase(deps: ObjectDeps, target: ObjectTarget): Promise<void> {
  const name = databaseName(target);
  const config = writableConfig(deps, target.scope, 'drop a database');
  if (!config || !name) return;
  if (isFileDialect(config.dialect)) {
    deps.ui.info(`A ${DIALECT_NAME[config.dialect]} database is a file; delete the file instead.`);
    return;
  }
  if (refuseConnectionDatabase(deps, config, name, 'drop')) return;
  const force = config.dialect === 'postgres' ? await askForce(deps, config, name) : { force: false };
  if (!force) return;
  await runPlan(
    deps,
    { connectionId: target.scope.connectionId },
    {
      title: `Drop database ${name}`,
      action: 'Drop',
      statements: [buildDropDatabase(config.dialect, name, { force: force.force })],
      destructive: true,
      confirmName: name,
      database: config.dialect === 'postgres' ? effectiveDatabase(config) : undefined,
      releaseDatabase: config.dialect === 'postgres' ? name : undefined,
      notes: ['Every table and all data in the database are deleted.', ...(force.note ? [force.note] : [])],
      success: `Dropped database ${name}.`,
    },
    { connectionId: target.scope.connectionId, ...(config.dialect === 'postgres' ? { database: name } : { schema: name }) },
  );
}
