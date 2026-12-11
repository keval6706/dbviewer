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

  constructor(
    private readonly state: vscode.Memento,
    private readonly secrets: vscode.SecretStorage,
  ) {}

  list(): ConnectionConfig[] {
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
    const others = this.list().filter((c) => c.id !== config.id);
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
    await this.write(this.list().map((c) => byId.get(c.id) ?? c));
  }

  async remove(id: string): Promise<void> {
    await this.write(this.list().filter((c) => c.id !== id));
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
