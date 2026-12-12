/** Confirms and runs an ObjectPlan on its own session, then records history and refreshes the tree. */
import type { DatabaseAdapter } from '../../adapters/types';
import type { ConnectionManager } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import type { QueryHistory } from '../../query/history';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { checkTypedName, confirmationText, readOnlyRefusal, typeToConfirmPrompt, type ObjectPlan } from './plan';
import type { ObjectScope } from './target';
import type { ObjectUi } from './ui';

/** Manager channel for object commands, so they never run inside an editor's open transaction. */
export const OBJECTS_CHANNEL = 'objects';

/** Tables (or whole schemas/databases) whose open table tabs should close after a change. */
export interface AffectedObjects {
  readonly connectionId: string;
  readonly database?: string;
  readonly schema?: string;
  readonly table?: string;
}

export interface ObjectDeps {
  readonly manager: ConnectionManager;
  readonly ui: ObjectUi;
  readonly history?: Pick<QueryHistory, 'record'>;
  readonly refreshExplorer: () => void;
  /** Opens SQL in a new editor bound to the scope (New Table). */
  readonly openEditor: (scope: ObjectScope, content: string) => Promise<void>;
  /** Closes open table tabs of dropped or renamed objects. */
  readonly closeTables: (affected: AffectedObjects) => void;
}

/** The connection, or undefined (after telling the user) when it is read-only. */
export function writableConfig(deps: ObjectDeps, scope: ObjectScope, what: string): ConnectionConfig | undefined {
  const config = deps.manager.config(scope.connectionId);
  if (config.readOnly) {
    deps.ui.error(readOnlyRefusal(config, what));
    return undefined;
  }
  return config;
}

async function confirmPlan(ui: ObjectUi, config: ConnectionConfig, plan: ObjectPlan): Promise<boolean> {
  const text = confirmationText(config, plan);
  if (!(await ui.confirm(text.message, text.detail, plan.destructive ? `${plan.action}…` : plan.action))) {
    return false;
  }
  if (!plan.destructive || !plan.confirmName) {
    return true;
  }
  const expected = plan.confirmName;
  const typed = await ui.input({
    title: plan.title,
    prompt: typeToConfirmPrompt(config, plan),
    placeHolder: expected,
    validate: (value) => checkTypedName(expected, value),
  });
  return typed === expected;
}

async function runStatements(adapter: DatabaseAdapter, plan: ObjectPlan): Promise<void> {
  if (plan.transactional && plan.statements.length > 1) {
    await adapter.executeInTransaction(plan.statements.map((sql) => ({ sql, params: [] })));
    return;
  }
  for (const sql of plan.statements) {
    await adapter.query(sql, [], { maxRows: 1 });
  }
}

async function record(deps: ObjectDeps, scope: ObjectScope, database: string | undefined, plan: ObjectPlan, error?: string): Promise<void> {
  if (!deps.history) return;
  for (const sql of plan.statements) {
    await deps.history.record({ sql, connectionId: scope.connectionId, database, error }).catch((e: unknown) => log.warn(`Recording history failed: ${errorMessage(e)}`));
  }
}

/**
 * Asks for confirmation, then runs the plan. Returns true when it ran successfully.
 * PostgreSQL, MySQL and DuckDB use a dedicated session that is closed afterwards; SQLite uses the
 * connection's own session, because a second session would hold a separate copy of the file.
 */
export async function runPlan(deps: ObjectDeps, scope: ObjectScope, plan: ObjectPlan, affected?: AffectedObjects): Promise<boolean> {
  const config = writableConfig(deps, scope, plan.title.toLowerCase());
  if (!config || !(await confirmPlan(deps.ui, config, plan))) {
    return false;
  }
  const database = plan.database ?? scope.database;
  const channel = config.dialect === 'sqlite' ? undefined : OBJECTS_CHANNEL;
  try {
    const adapter = await deps.manager.adapter(scope.connectionId, database, channel);
    if (plan.releaseDatabase) {
      await deps.manager.closeDatabaseSessions(scope.connectionId, plan.releaseDatabase);
    }
    await runStatements(adapter, plan);
  } catch (error) {
    const message = errorMessage(error);
    log.error(`${plan.title} failed`, error);
    await record(deps, scope, database, plan, message);
    deps.ui.error(`Could not ${plan.title.charAt(0).toLowerCase()}${plan.title.slice(1)}: ${message}`);
    return false;
  } finally {
    if (channel) {
      await deps.manager.closeChannel(scope.connectionId, database, channel).catch(() => undefined);
    }
  }
  log.info(`${plan.title}: ${plan.statements.join('; ')}`);
  await record(deps, scope, database, plan);
  if (affected) deps.closeTables(affected);
  deps.refreshExplorer();
  deps.ui.info(plan.success);
  return true;
}
