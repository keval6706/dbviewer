import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import type { FeatureContext } from '../context';

/** What one diagram shows: some schemas of one database. */
export interface ErdTarget {
  readonly connectionId: string;
  /** PostgreSQL database; undefined means the connection's default. */
  readonly database?: string;
  readonly schemas: readonly string[];
  readonly title: string;
}

interface Scope {
  readonly connectionId: string;
  readonly database?: string;
}

const ALL_SCHEMAS = '$(list-tree) All schemas';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

function scopeOf(value: unknown): Scope | undefined {
  const scope = asRecord(value);
  if (typeof scope?.connectionId !== 'string') {
    return undefined;
  }
  return typeof scope.database === 'string' ? { connectionId: scope.connectionId, database: scope.database } : { connectionId: scope.connectionId };
}

function titleFor(ctx: FeatureContext, scope: Scope, schemas: readonly string[]): string {
  const config = ctx.manager.config(scope.connectionId);
  const where = config.dialect === 'postgres' ? `${effectiveDatabase(config, scope.database)}.` : '';
  const what = schemas.length === 1 ? schemas[0] : `${schemas.length} schemas`;
  return `ER: ${config.name} · ${where}${what}`;
}

/** Asks which schema to draw; PostgreSQL also offers all of them. Undefined when cancelled. */
async function pickSchemas(ctx: FeatureContext, scope: Scope): Promise<readonly string[] | undefined> {
  const config = ctx.manager.config(scope.connectionId);
  if (config.dialect === 'sqlite') {
    return ['main'];
  }
  const adapter = await ctx.manager.adapter(scope.connectionId, scope.database);
  const schemas = await adapter.listSchemas();
  if (schemas.length === 0) {
    throw new Error('This database has no schemas you can read.');
  }
  if (schemas.length === 1) {
    return schemas;
  }
  const items = config.dialect === 'postgres' ? [ALL_SCHEMAS, ...schemas] : schemas;
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: config.dialect === 'mysql' ? 'Draw the ER diagram of which database?' : 'Draw the ER diagram of which schema?',
  });
  if (!picked) {
    return undefined;
  }
  return picked === ALL_SCHEMAS ? schemas : [picked];
}

async function pickConnection(ctx: FeatureContext): Promise<Scope | undefined> {
  const connections = ctx.manager.store.list();
  if (connections.length === 0) {
    void vscode.window.showWarningMessage('Add a database connection first.');
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(
    connections.map((c) => ({ label: c.name, description: c.dialect, id: c.id })),
    { placeHolder: 'Draw an ER diagram for which connection?' },
  );
  return picked ? { connectionId: picked.id } : undefined;
}

/**
 * Works out what to draw from the tree node the command was run on:
 * a schema draws that schema; a connection or PostgreSQL database asks which schema.
 */
export async function resolveErdTarget(ctx: FeatureContext, arg: unknown): Promise<ErdTarget | undefined> {
  const node = asRecord(arg);
  let scope: Scope | undefined;
  let schemas: readonly string[] | undefined;
  if (node?.type === 'schema' && typeof node.schema === 'string') {
    scope = scopeOf(node.scope);
    schemas = [node.schema];
  } else if (node?.type === 'database') {
    scope = scopeOf(node.scope);
  } else if (node?.type === 'connection') {
    const id = asRecord(node.config)?.id;
    scope = typeof id === 'string' ? { connectionId: id } : undefined;
  } else {
    scope = await pickConnection(ctx);
  }
  if (!scope) {
    return undefined;
  }
  schemas ??= await pickSchemas(ctx, scope);
  if (!schemas) {
    return undefined;
  }
  return { ...scope, schemas, title: titleFor(ctx, scope, schemas) };
}
