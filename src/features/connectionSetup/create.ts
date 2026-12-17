/** Saving connections created by commands (URL, workspace discovery). */
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { validateConnection, type ConnectionConfig, type Environment } from '../../connections/model';
import type { ConnectionStore } from '../../connections/store';
import { NAME_MAX, normalizeHost } from '../../shared/connectionRules';
import { isFileDialect } from '../../shared/dialects';
import type { Dialect } from '../../shared/types';
import type { ExplorerNode } from '../../tree/explorer';

export interface NewConnectionFields {
  readonly name: string;
  readonly dialect: Dialect;
  readonly host: string;
  readonly port: number | string;
  readonly user: string;
  readonly database: string;
  readonly ssl: boolean;
  readonly sslVerify: boolean;
  readonly filePath: string;
  /** Defaults to 'none'. */
  readonly environment?: Environment;
}

/** Validates and saves a new connection; the password goes to SecretStorage only. */
export async function saveNewConnection(store: ConnectionStore, fields: NewConnectionFields, password: string): Promise<ConnectionConfig> {
  const result = validateConnection({
    ...fields,
    id: randomUUID(),
    name: fields.name.slice(0, NAME_MAX),
    host: normalizeHost(fields.host),
    ssh: null,
    environment: fields.environment ?? 'none',
    readOnly: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.join('; '));
  }
  await store.save(result.value, { password: isFileDialect(fields.dialect) ? '' : password, sshSecret: '' });
  return result.value;
}

/** Lower-cased names in use, for uniqueName(). */
export function takenNames(store: ConnectionStore): Set<string> {
  return new Set(store.list().map((c) => c.name.trim().toLowerCase()));
}

/** Offers to connect to or edit a connection that was just added. */
export async function offerNextStep(config: ConnectionConfig, message: string): Promise<void> {
  const node: ExplorerNode = { type: 'connection', config };
  const choice = await vscode.window.showInformationMessage(message, 'Connect', 'Edit');
  if (choice === 'Connect') await vscode.commands.executeCommand('dataStudio.connect', node);
  else if (choice === 'Edit') await vscode.commands.executeCommand('dataStudio.editConnection', node);
}
