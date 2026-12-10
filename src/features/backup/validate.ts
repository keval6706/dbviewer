/**
 * Shape checks for backup and restore requests from the webview. Values are then checked again
 * by the argument builders (args.ts) for anything a tool could read as a flag.
 */
import { z } from 'zod';
import type { BackupRequest, RestoreRequest } from '../../shared/backupProtocol';
import type { Dialect } from '../../shared/types';

const MAX_ITEMS = 500;
const name = z.string().trim().min(1).max(1024);
const names = z.array(name).max(MAX_ITEMS);
const path = z.string().min(1).max(4096);

const pgOptions = z.object({
  kind: z.literal('postgres'),
  format: z.enum(['plain', 'custom', 'directory', 'tar']),
  content: z.enum(['all', 'schema', 'data']),
  includeSchemas: names,
  excludeSchemas: names,
  includeTables: names,
  excludeTables: names,
  noOwner: z.boolean(),
  clean: z.boolean(),
  ifExists: z.boolean(),
});

const mysqlOptions = z.object({
  kind: z.literal('mysql'),
  singleTransaction: z.boolean(),
  routines: z.boolean(),
  triggers: z.boolean(),
  events: z.boolean(),
  noData: z.boolean(),
  tables: names,
});

const sqliteOptions = z.object({ kind: z.literal('sqlite') });

const backupShape = z.object({
  database: z.string().max(1024),
  outputPath: path,
  options: z.discriminatedUnion('kind', [pgOptions, mysqlOptions, sqliteOptions]),
});

const restoreShape = z.object({
  database: z.string().max(1024),
  inputPath: path,
  options: z.object({
    pgFormat: z.enum(['auto', 'plain', 'archive']),
    clean: z.boolean(),
    ifExists: z.boolean(),
    noOwner: z.boolean(),
    singleTransaction: z.boolean(),
  }),
});

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.join('.') || 'request'}: ${issue.message}` : 'invalid request';
}

/** Parses an untrusted backup request; the options must match the connection's dialect. */
export function parseBackupRequest(raw: unknown, dialect: Dialect): BackupRequest {
  const parsed = backupShape.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid backup settings (${firstIssue(parsed.error)}).`);
  if (parsed.data.options.kind !== dialect) throw new Error('The backup settings do not match this connection type.');
  return parsed.data;
}

export function parseRestoreRequest(raw: unknown): RestoreRequest {
  const parsed = restoreShape.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid restore settings (${firstIssue(parsed.error)}).`);
  return parsed.data;
}
