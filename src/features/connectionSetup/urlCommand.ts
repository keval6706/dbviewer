/** "Add Connection from URL…": parse a pasted URL, ask for a name, save (password as a secret). */
import * as vscode from 'vscode';
import { DEFAULT_PORTS } from '../../connections/model';
import type { ConnectionStore } from '../../connections/store';
import { NAME_MAX } from '../../shared/connectionRules';
import { parseConnectionUrl, suggestConnectionName } from '../../shared/connectionUrl';
import { offerNextStep, saveNewConnection, takenNames } from './create';
import { uniqueName } from './transfer';

export async function addConnectionFromUrl(store: ConnectionStore, refresh: () => void): Promise<void> {
  const url = await vscode.window.showInputBox({
    title: 'Add Connection from URL',
    prompt: 'postgres://user:password@host:5432/db?sslmode=require, mysql://…, mariadb://…, sqlite:///full/path/app.db or duckdb:///full/path/sales.parquet. Hidden because it may contain a password.',
    placeHolder: 'postgres://user:password@localhost:5432/app',
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => {
      if (value.trim() === '') return null;
      const result = parseConnectionUrl(value);
      return result.ok ? null : result.error;
    },
  });
  if (!url?.trim()) return;
  const parsed = parseConnectionUrl(url);
  if (!parsed.ok) {
    void vscode.window.showErrorMessage(parsed.error);
    return;
  }
  const taken = takenNames(store);
  const name = await vscode.window.showInputBox({
    title: 'Add Connection from URL',
    prompt: 'Name for the connection',
    value: uniqueName(suggestConnectionName(parsed.value).slice(0, NAME_MAX), taken),
    ignoreFocusOut: true,
    validateInput: (value) => {
      const text = value.trim();
      if (!text) return 'Name is required';
      if (text.length > NAME_MAX) return `Name must be at most ${NAME_MAX} characters`;
      return taken.has(text.toLowerCase()) ? 'Another connection already uses this name' : null;
    },
  });
  if (!name?.trim()) return;
  const { password, port, ...fields } = parsed.value;
  const config = await saveNewConnection(store, { ...fields, name: name.trim(), port: port || DEFAULT_PORTS[fields.dialect] }, password);
  refresh();
  await offerNextStep(config, `Added connection "${config.name}".`);
}
