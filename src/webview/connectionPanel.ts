import { randomUUID } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import { DEFAULT_PORTS, validateConnection, type ConnectionConfig, type ConnectionSecrets } from '../connections/model';
import { openSession } from '../connections/session';
import type { ConnectionFormValues, WebviewMessage } from '../shared/protocol';
import { errorMessage } from '../util/errors';
import { bindPanel, renderHtml, webviewOptions } from './html';

function toFormValues(config: ConnectionConfig | undefined): ConnectionFormValues {
  return {
    id: config?.id ?? randomUUID(),
    name: config?.name ?? '',
    dialect: config?.dialect ?? 'postgres',
    host: config?.host || 'localhost',
    port: String(config?.port || DEFAULT_PORTS.postgres),
    user: config?.user ?? '',
    database: config?.database ?? '',
    ssl: config?.ssl ?? false,
    sslVerify: config?.sslVerify ?? true,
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
    dialect: values.dialect,
    host: values.host,
    port: values.port,
    user: values.user,
    database: values.database,
    ssl: values.ssl === true,
    sslVerify: values.sslVerify !== false,
    filePath: values.filePath,
    ssh: values.useSsh
      ? { host: values.sshHost, port: values.sshPort, user: values.sshUser, auth: values.sshAuth, privateKeyPath: values.sshKeyPath }
      : null,
  };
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

  private parse(values: ConnectionFormValues): ConnectionConfig | undefined {
    const result = validateConnection({ ...(fromFormValues(values) as object), id: this.connectionId });
    if (!result.ok) {
      this.post({ type: 'formStatus', kind: 'error', messages: result.errors });
      return undefined;
    }
    return result.value;
  }

  private async secrets(values: ConnectionFormValues, config: ConnectionConfig): Promise<ConnectionSecrets> {
    const saved = this.existing
      ? await this.manager.store.getSecrets(this.connectionId)
      : { password: '', sshSecret: '' };
    const pick = (entered: unknown, clear: unknown, keep: string) =>
      clear === true ? '' : typeof entered === 'string' && entered !== '' ? entered : keep;
    return {
      password: config.dialect === 'sqlite' ? '' : pick(values.password, values.clearPassword, saved.password),
      // A connection without SSH keeps no SSH secret.
      sshSecret: config.ssh ? pick(values.sshSecret, values.clearSshSecret, saved.sshSecret) : '',
    };
  }

  /** For SQLite, offers to create the file when it does not exist. Returns false if the user declines. */
  private async ensureSqliteFile(config: ConnectionConfig): Promise<boolean> {
    if (config.dialect !== 'sqlite' || (await stat(config.filePath).catch(() => undefined))) {
      return true;
    }
    const answer = await vscode.window.showWarningMessage(
      `${config.filePath} does not exist. Create a new, empty SQLite database there?`,
      { modal: true },
      'Create Database',
    );
    if (answer !== 'Create Database') {
      this.post({ type: 'formStatus', kind: 'error', messages: ['SQLite file not found.'] });
      return false;
    }
    // "wx" fails instead of overwriting if the file appeared in the meantime.
    await writeFile(config.filePath, '', { flag: 'wx' });
    return true;
  }

  private async test(values: ConnectionFormValues): Promise<void> {
    const config = this.parse(values);
    if (!config) {
      return;
    }
    try {
      if (!(await this.ensureSqliteFile(config))) {
        return;
      }
      this.post({ type: 'formStatus', kind: 'info', messages: ['Connecting…'] });
      const session = await openSession(config, await this.secrets(values, config), { wasmPath: this.wasmPath(), verifyHost: this.manager.verifyHost });
      await session.close();
      this.post({ type: 'formStatus', kind: 'success', messages: ['Connection succeeded.'] });
    } catch (error) {
      this.post({ type: 'formStatus', kind: 'error', messages: [errorMessage(error)] });
    }
  }

  private async save(values: ConnectionFormValues): Promise<void> {
    const config = this.parse(values);
    if (!config) {
      return;
    }
    if (!(await this.ensureSqliteFile(config))) {
      return;
    }
    await this.manager.disconnect(config.id);
    await this.manager.store.save(config, await this.secrets(values, config));
    await vscode.commands.executeCommand('dataStudio.refresh');
    void vscode.window.showInformationMessage(`Saved connection "${config.name}".`);
    this.panel.dispose();
  }

  private async pickPath(field: 'filePath' | 'sshKeyPath', dialect: string): Promise<void> {
    const forDb = field === 'filePath';
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: forDb ? 'Use Database File' : 'Use Private Key',
      filters: forDb && dialect === 'sqlite' ? { SQLite: ['db', 'sqlite', 'sqlite3', 'db3'], 'All files': ['*'] } : undefined,
    });
    if (picked?.[0]) {
      this.post({ type: 'pickedPath', field, path: picked[0].fsPath });
    }
  }

  private wasmPath(): string {
    return vscode.Uri.joinPath(this.extensionUri, 'dist', 'sql-wasm.wasm').fsPath;
  }
}
