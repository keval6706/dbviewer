import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import type { ScriptOptions } from '../../shared/scriptsProtocol';
import type { Dialect } from '../../shared/types';
import { errorMessage, isEngineDeclined } from '../../util/errors';
import type { FeatureContext } from '../context';
import { supportsScriptTransaction } from './scriptRunner';

export interface ScriptTarget {
  readonly connectionId: string;
  /** PostgreSQL database; undefined means the connection's default. */
  readonly database: string | undefined;
}

interface ConnectionItem extends vscode.QuickPickItem {
  readonly id: string;
}

/** Asks which connection (and, for PostgreSQL, which database) to run on. `preferred` is listed first. */
export async function pickTarget(ctx: FeatureContext, preferred?: ScriptTarget): Promise<ScriptTarget | undefined> {
  const connections = ctx.store.list();
  if (connections.length === 0) {
    const choice = await vscode.window.showWarningMessage('Add a database connection first.', 'Add Connection');
    if (choice) await vscode.commands.executeCommand('dataStudio.addConnection');
    return undefined;
  }
  const items: ConnectionItem[] = connections
    .map((c) => ({
      id: c.id,
      label: c.name,
      description: [c.dialect, c.environment !== 'none' ? c.environment.toUpperCase() : '', c.readOnly ? 'read-only' : '']
        .filter(Boolean)
        .join(' · '),
      detail: c.id === preferred?.connectionId ? 'Connection of this file' : undefined,
    }))
    .sort((a, b) => Number(b.id === preferred?.connectionId) - Number(a.id === preferred?.connectionId));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Run the script on which connection?' });
  if (!picked) return undefined;
  const preferredDb = picked.id === preferred?.connectionId ? preferred.database : undefined;
  const database = await pickDatabase(ctx, picked.id, preferredDb);
  return database === null ? undefined : { connectionId: picked.id, database };
}

/** For PostgreSQL, asks which database on the server. Null when cancelled. */
async function pickDatabase(ctx: FeatureContext, connectionId: string, preferred: string | undefined): Promise<string | undefined | null> {
  const config = ctx.manager.config(connectionId);
  if (config.dialect !== 'postgres') return undefined;
  const fallback = effectiveDatabase(config, preferred);
  let databases: string[];
  try {
    databases = await (await ctx.manager.adapter(connectionId)).listDatabases();
  } catch (error) {
    if (isEngineDeclined(error)) throw error;
    throw new Error(`Could not connect to "${config.name}": ${errorMessage(error)}`);
  }
  if (databases.length <= 1) return databases[0] ?? fallback;
  const items = databases
    .map((name) => ({ label: name, description: name === fallback ? 'current' : undefined }))
    .sort((a, b) => Number(b.label === fallback) - Number(a.label === fallback));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: `Which database on ${config.name}?` });
  return picked ? picked.label : null;
}

interface OptionItem extends vscode.QuickPickItem {
  readonly key: 'continue' | 'transaction';
}

/** Asks for run options. Defaults: stop on the first error, no transaction. Undefined when cancelled. */
export async function pickOptions(dialect: Dialect): Promise<ScriptOptions | undefined> {
  const items: OptionItem[] = [
    { key: 'continue', label: 'Continue after errors', description: 'Default: stop at the first failing statement' },
  ];
  if (supportsScriptTransaction(dialect)) {
    items.push({
      key: 'transaction',
      label: 'Wrap in one transaction',
      description: 'All or nothing; stops at the first error and rolls back',
      detail: dialect === 'mysql' ? 'MySQL commits implicitly on DDL (CREATE, ALTER, DROP…), which cannot be rolled back.' : undefined,
    });
  }
  const picked = await vscode.window.showQuickPick(items, {
    canPickMany: true,
    title: 'Script options',
    placeHolder: 'Tick options, or press Enter to run with the defaults',
  });
  if (!picked) return undefined;
  const keys = new Set(picked.map((item) => item.key));
  const transaction = keys.has('transaction');
  return { stopOnError: transaction || !keys.has('continue'), transaction };
}
