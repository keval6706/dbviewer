import { randomUUID } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import { createDuckDbFile } from '../adapters/duckdb/instances';
import type { DatabaseAdapter } from '../adapters/types';
import type { ConnectionManager } from '../connections/manager';
import { DEFAULT_PORTS, validateConnection, type ConnectionConfig, type ConnectionSecrets } from '../connections/model';
import { openSession } from '../connections/session';
import { listFolders } from '../features/connectionSetup/folders';
import { readSshHosts } from '../features/connectionSetup/sshConfigReader';
import { normalizeHost } from '../shared/connectionRules';
import { parseConnectionForm } from '../shared/connectionSchema';
import { DIALECT_NAME, isFileDialect, type FileDialect } from '../shared/dialects';
import { dataFileFormat, DUCKDB_DATA_EXTENSIONS, DUCKDB_DATABASE_EXTENSIONS } from '../shared/duckdbFiles';
import type { ConnectionFormValues, WebviewMessage } from '../shared/protocol';
import { errorMessage, isEngineDeclined } from '../util/errors';
import { expandHome } from '../util/paths';
import { bindPanel, renderHtml, webviewOptions } from './html';

function toFormValues(config: ConnectionConfig | undefined): ConnectionFormValues {
  return {
    id: config?.id ?? randomUUID(),
    name: config?.name ?? '',
    folder: config?.folder ?? '',
    dialect: config?.dialect ?? 'postgres',
    host: config?.host || 'localhost',
    port: String(config?.port || DEFAULT_PORTS.postgres),
    user: config?.user ?? '',
    database: config?.database ?? '',
    ssl: config?.ssl ?? false,
    sslVerify: config?.sslVerify ?? true,
    environment: config?.environment ?? 'none',
    readOnly: config?.readOnly ?? false,
    filePath: config?.filePath ?? '',
    useSsh: Boolean(config?.ssh),
    sshHost: config?.ssh?.host ?? '',
    sshPort: String(config?.ssh?.port ?? 22),
    sshUser: config?.ssh?.user ?? '',
    sshAuth: config?.ssh?.auth ?? 'password',
    sshKeyPath: config?.ssh?.privateKeyPath ?? '',
    password: '',
    sshSecret: '',
    clearPassword: false,
    clearSshSecret: false,
  };
}

function fromFormValues(values: ConnectionFormValues): unknown {
  return {
    id: values.id,
    name: values.name,
    folder: values.folder ?? '',
    dialect: values.dialect,
    host: normalizeHost(values.host),
    port: values.port,
    user: values.user,
    database: values.database,
    ssl: values.ssl === true,
    sslVerify: values.sslVerify !== false,
    environment: values.environment,
    readOnly: values.readOnly === true,
    filePath: expandHome(values.filePath.trim()),
    ssh: values.useSsh
      ? { host: normalizeHost(values.sshHost), port: values.sshPort, user: values.sshUser, auth: values.sshAuth, privateKeyPath: values.sshKeyPath }
      : null,
  };
}

const VERSION_SQL: Readonly<Record<ConnectionConfig['dialect'], string>> = {
  postgres: 'SELECT version()',
  mysql: 'SELECT VERSION()',
  sqlite: "SELECT 'SQLite ' || sqlite_version()",
  duckdb: "SELECT 'DuckDB ' || ltrim(version(), 'v')",
};

const FILE_FILTERS: Readonly<Record<FileDialect, Record<string, string[]>>> = {
  sqlite: { SQLite: ['db', 'sqlite', 'sqlite3', 'db3'], 'All files': ['*'] },
  duckdb: {
    'DuckDB, Parquet, CSV and JSON': [...DUCKDB_DATABASE_EXTENSIONS, ...DUCKDB_DATA_EXTENSIONS],
    'All files': ['*'],
  },
};

/** The server's version string, shortened for display; empty when it cannot be read. */
async function serverVersion(adapter: DatabaseAdapter): Promise<string> {
  try {
    const result = await adapter.query(VERSION_SQL[adapter.dialect], [], { maxRows: 1, timeoutMs: 5_000 });
    const raw = String(result.rows[0]?.[0] ?? '');
    // MySQL reports "8.4.3"; MariaDB reports "10.11.6-MariaDB-log".
    const text = adapter.dialect !== 'mysql' ? raw : /mariadb/i.test(raw) ? `MariaDB ${raw.split('-')[0]}` : `MySQL ${raw}`;
    // "PostgreSQL 16.4 on x86_64-pc-linux-musl, compiled by ..." -> "PostgreSQL 16.4"
    return text.split(' on ')[0].split(',')[0].trim().slice(0, 80);
  } catch {
    return '';
  }
}

/** Form for adding or editing a connection. Secrets go straight to SecretStorage and are never sent back. */
export class ConnectionPanel {
  private readonly post: ReturnType<typeof bindPanel>['post'];
  /** Chosen by the host: the saved id when editing, a fresh one for a new connection. Never taken from the webview. */
  private readonly connectionId: string;

  static show(extensionUri: vscode.Uri, manager: ConnectionManager, existing?: ConnectionConfig): void {
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.connection',
      existing ? `Edit ${existing.name}` : 'New Connection',
      vscode.ViewColumn.Active,
      webviewOptions(extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'database.svg');
    new ConnectionPanel(panel, extensionUri, manager, existing);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly manager: ConnectionManager,
    private readonly existing: ConnectionConfig | undefined,
  ) {
    this.connectionId = existing?.id ?? randomUUID();
    const binding = bindPanel(panel, (message) => this.handle(message));
    this.post = binding.post;
    panel.onDidDispose(() => binding.disposable.dispose());
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'connection');
  }

  private async handle(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready': {
        const saved = this.existing ? await this.manager.store.getSecrets(this.connectionId) : undefined;
        this.post({
          type: 'connectionForm',
          values: { ...toFormValues(this.existing), id: this.connectionId },
          isNew: !this.existing,
          hasPassword: Boolean(saved?.password),
          hasSshSecret: Boolean(saved?.sshSecret),
        });
        // Suggestions arrive separately so a slow or missing ~/.ssh/config never delays the form.
        this.post({
          type: 'connectionFormOptions',
          folders: listFolders(this.manager.store.list()),
          sshHosts: await readSshHosts(),
        });
        return;
      }
      case 'pickPath':
        return this.pickPath(message.field, message.dialect);
      case 'testConnection':
        return this.test(message.values);
      case 'saveConnection':
        return this.save(message.values);
      default:
        return undefined;
    }
  }

  /** Validates the untrusted form with the shared schema, then builds the stored config. */
  private parse(raw: unknown): { config: ConnectionConfig; values: ConnectionFormValues } | undefined {
    const form = parseConnectionForm(raw);
    if (!form.ok) {
      this.post({ type: 'formStatus', kind: 'error', messages: [...form.formErrors], fieldErrors: form.fieldErrors });
      return undefined;
    }
    const duplicate = this.manager.store
      .list()
      .some((c) => c.id !== this.connectionId && c.name.trim().toLowerCase() === form.values.name.trim().toLowerCase());
    if (duplicate) {
      this.post({ type: 'formStatus', kind: 'error', messages: [], fieldErrors: { name: 'Another connection already uses this name' } });
      return undefined;
    }
    const result = validateConnection({ ...(fromFormValues(form.values) as object), id: this.connectionId });
    if (!result.ok) {
      this.post({ type: 'formStatus', kind: 'error', messages: result.errors });
      return undefined;
    }
    return { config: result.value, values: form.values };
  }

  private async secrets(values: ConnectionFormValues, config: ConnectionConfig): Promise<ConnectionSecrets> {
    const saved = this.existing
      ? await this.manager.store.getSecrets(this.connectionId)
      : { password: '', sshSecret: '' };
    const pick = (entered: unknown, clear: unknown, keep: string) =>
      clear === true ? '' : typeof entered === 'string' && entered !== '' ? entered : keep;
    return {
      password: isFileDialect(config.dialect) ? '' : pick(values.password, values.clearPassword, saved.password),
      // A connection without SSH keeps no SSH secret.
      sshSecret: config.ssh ? pick(values.sshSecret, values.clearSshSecret, saved.sshSecret) : '',
    };
  }

  /** Offers to create a missing SQLite or DuckDB database. Returns false if the user declines or a data file is missing. */
  private async ensureDatabaseFile(config: ConnectionConfig): Promise<boolean> {
    const { dialect } = config;
    if (!isFileDialect(dialect) || (await stat(config.filePath).catch(() => undefined))) {
      return true;
    }
    const name = DIALECT_NAME[dialect];
    if (dialect === 'duckdb' && dataFileFormat(config.filePath)) {
      this.post({ type: 'formStatus', kind: 'error', messages: [], fieldErrors: { filePath: 'This file does not exist' } });
      return false;
    }
    const answer = await vscode.window.showWarningMessage(
      `${config.filePath} does not exist. Create a new, empty ${name} database there?`,
      { modal: true },
      'Create Database',
    );
    if (answer !== 'Create Database') {
      this.post({ type: 'formStatus', kind: 'error', messages: [`${name} file not found.`] });
      return false;
    }
    if (dialect === 'duckdb') await createDuckDbFile(config.filePath);
    // "wx" fails instead of overwriting if the file appeared in the meantime.
    else await writeFile(config.filePath, '', { flag: 'wx' });
    return true;
  }

  private async test(raw: unknown): Promise<void> {
    const parsed = this.parse(raw);
    if (!parsed) {
      return;
    }
    const { config, values } = parsed;
    try {
      if (!(await this.ensureDatabaseFile(config))) {
        return;
      }
      this.post({ type: 'formStatus', kind: 'info', messages: ['Connecting…'] });
      const started = Date.now();
      const session = await openSession(config, await this.secrets(values, config), { wasmPath: this.wasmPath(), verifyHost: this.manager.verifyHost });
      const elapsed = Date.now() - started;
      const version = await serverVersion(session.adapter);
      await session.close();
      this.post({
        type: 'formStatus',
        kind: 'success',
        messages: [`Connected in ${elapsed} ms${version ? ` to ${version}` : ''}.`],
      });
    } catch (error) {
      // No messages: the form just becomes usable again after the user declined the DuckDB download.
      this.post({ type: 'formStatus', kind: 'error', messages: isEngineDeclined(error) ? [] : [errorMessage(error)] });
    }
  }

  private async save(raw: unknown): Promise<void> {
    const parsed = this.parse(raw);
    if (!parsed) {
      return;
    }
    const { config, values } = parsed;
    try {
      if (!(await this.ensureDatabaseFile(config))) {
        return;
      }
      await this.manager.disconnect(config.id);
      await this.manager.store.save(config, await this.secrets(values, config));
    } catch (error) {
      this.post({ type: 'formStatus', kind: 'error', messages: isEngineDeclined(error) ? [] : [`Could not save: ${errorMessage(error)}`] });
      return;
    }
    await vscode.commands.executeCommand('dataStudio.refresh');
    void vscode.window.showInformationMessage(`Saved connection "${config.name}".`);
    this.panel.dispose();
  }

  private async pickPath(field: 'filePath' | 'sshKeyPath', dialect: string): Promise<void> {
    const forDb = field === 'filePath';
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: forDb ? (dialect === 'duckdb' ? 'Use File' : 'Use Database File') : 'Use Private Key',
      filters: forDb ? FILE_FILTERS[dialect === 'duckdb' ? 'duckdb' : 'sqlite'] : undefined,
    });
    if (picked?.[0]) {
      this.post({ type: 'pickedPath', field, path: picked[0].fsPath });
    }
  }

  private wasmPath(): string {
    return vscode.Uri.joinPath(this.extensionUri, 'dist', 'sql-wasm.wasm').fsPath;
  }
}
