import type * as vscode from 'vscode';
import { validateConnection, type ConnectionConfig, type ConnectionSecrets } from './model';

const CONNECTIONS_KEY = 'dataStudio.connections.v1';

function secretKey(id: string, kind: keyof ConnectionSecrets): string {
  return `dataStudio.connection.${id}.${kind}`;
}

/**
 * Saves connection settings in globalState and secrets in SecretStorage
 * (the OS keychain), so passwords never land in settings files.
 */
export class ConnectionStore {
  /**
   * The list as this window last wrote it. VS Code's globalState can briefly hand back an
   * older value right after an update (seen on Linux), so reads use this copy once set.
   */
  private current: readonly unknown[] | undefined;
  /** Connections kept only for this window (never written to globalState), by id. */
  private readonly unsaved = new Map<string, ConnectionConfig>();

  constructor(
    private readonly state: vscode.Memento,
    private readonly secrets: vscode.SecretStorage,
  ) {}

  /** Saved connections, then the ones kept only for this window. */
  list(): ConnectionConfig[] {
    const saved = this.persisted().filter((c) => !this.unsaved.has(c.id));
    return [...saved, ...this.unsaved.values()];
  }

  /**
   * Adds a connection that lives only until the window closes: it is listed, resolved and shown
   * like any other, but never written to globalState. Saving it later (e.g. after editing) keeps it.
   */
  addUnsaved(config: ConnectionConfig): void {
    const result = validateConnection(config);
    if (!result.ok) {
      throw new Error(`Invalid connection: ${result.errors.join(', ')}`);
    }
    this.unsaved.set(config.id, result.value);
  }

  /** True for a connection added with addUnsaved and not saved since. */
  isUnsaved(id: string): boolean {
    return this.unsaved.has(id);
  }

  private persisted(): ConnectionConfig[] {
    const raw = this.current ?? this.state.get<unknown[]>(CONNECTIONS_KEY, []);
    // Skip entries that no longer validate instead of failing the whole tree.
    return raw.flatMap((entry) => {
      const result = validateConnection(entry);
      return result.ok ? [result.value] : [];
    });
  }

  get(id: string): ConnectionConfig | undefined {
    return this.list().find((c) => c.id === id);
  }

  async save(config: ConnectionConfig, secrets: ConnectionSecrets): Promise<void> {
    this.unsaved.delete(config.id);
    const others = this.persisted().filter((c) => c.id !== config.id);
    await this.storeOrDelete(secretKey(config.id, 'password'), secrets.password);
    await this.storeOrDelete(secretKey(config.id, 'sshSecret'), secrets.sshSecret);
    await this.write([...others, config]);
  }

  /**
   * Replaces the settings of existing connections (matched by id) without touching their secrets,
   * e.g. to move them between folders. Unknown ids are ignored.
   */
  async updateConfigs(configs: readonly ConnectionConfig[]): Promise<void> {
    const byId = new Map(configs.map((c) => [c.id, c]));
    for (const [id, config] of byId) {
      if (this.unsaved.has(id)) this.unsaved.set(id, config);
    }
    await this.write(this.persisted().map((c) => byId.get(c.id) ?? c));
  }

  async remove(id: string): Promise<void> {
    this.unsaved.delete(id);
    await this.write(this.persisted().filter((c) => c.id !== id));
    await this.secrets.delete(secretKey(id, 'password'));
    await this.secrets.delete(secretKey(id, 'sshSecret'));
  }

  private async write(connections: readonly ConnectionConfig[]): Promise<void> {
    this.current = connections;
    await this.state.update(CONNECTIONS_KEY, connections);
  }

  private async storeOrDelete(key: string, value: string): Promise<void> {
    if (value) {
      await this.secrets.store(key, value);
    } else {
      await this.secrets.delete(key);
    }
  }

  async getSecrets(id: string): Promise<ConnectionSecrets> {
    return {
      password: (await this.secrets.get(secretKey(id, 'password'))) ?? '',
      sshSecret: (await this.secrets.get(secretKey(id, 'sshSecret'))) ?? '',
    };
  }
}
