import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../adapters/types';
import type { HostKeyVerifier } from '../ssh/tunnel';
import { log } from '../util/log';
import { describeConnection, type ConnectionConfig } from './model';
import { openSession, type Session } from './session';
import type { ConnectionStore } from './store';

/**
 * Owns live sessions. Connects lazily, reconnects when a connection has dropped,
 * and notifies listeners when the set changes.
 */
export class ConnectionManager implements vscode.Disposable {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, Promise<Session>>();
  /** Bumped on every disconnect, so a connect that finishes afterwards is discarded instead of kept. */
  private readonly generations = new Map<string, number>();
  private readonly changed = new vscode.EventEmitter<string>();
  readonly onDidChange = this.changed.event;
  private disposed = false;

  constructor(
    readonly store: ConnectionStore,
    private readonly wasmPath: string,
    readonly verifyHost: HostKeyVerifier,
  ) {}

  isConnected(id: string): boolean {
    return this.sessions.get(id)?.adapter.isAlive() ?? false;
  }

  /** Returns the adapter for a connection, connecting first if needed. Concurrent callers share one attempt. */
  async adapter(id: string): Promise<DatabaseAdapter> {
    const existing = this.sessions.get(id);
    if (existing?.adapter.isAlive()) {
      return existing.adapter;
    }
    if (existing) {
      // The connection dropped: close its tunnel and connect again.
      log.warn(`Connection "${this.store.get(id)?.name ?? id}" dropped; reconnecting`);
      this.sessions.delete(id);
      await existing.close().catch(() => undefined);
    }
    let attempt = this.pending.get(id);
    if (!attempt) {
      attempt = this.open(id).finally(() => this.pending.delete(id));
      this.pending.set(id, attempt);
    }
    return (await attempt).adapter;
  }

  async disconnect(id: string): Promise<void> {
    this.generations.set(id, this.generation(id) + 1);
    const session = this.sessions.get(id);
    this.sessions.delete(id);
    if (session) {
      log.info(`Disconnected from "${this.store.get(id)?.name ?? id}"`);
      await session.close().catch((error: unknown) => log.warn(`Closing "${id}" failed: ${String(error)}`));
    }
    this.changed.fire(id);
  }

  config(id: string): ConnectionConfig {
    const config = this.store.get(id);
    if (!config) {
      throw new Error('This connection no longer exists.');
    }
    return config;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const ids = new Set([...this.sessions.keys(), ...this.pending.keys()]);
    await Promise.all([...ids].map((id) => this.disconnect(id)));
    this.changed.dispose();
  }

  private generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }

  private async open(id: string): Promise<Session> {
    const generation = this.generation(id);
    const config = this.config(id);
    const secrets = await this.store.getSecrets(id);
    const started = Date.now();
    log.info(`Connecting to "${config.name}" (${describeConnection(config)})`);
    const session = await Promise.resolve(
      vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Connecting to ${config.name}…` }, () =>
        openSession(config, secrets, { wasmPath: this.wasmPath, verifyHost: this.verifyHost }),
      ),
    ).catch((error: unknown) => {
      log.error(`Connecting to "${config.name}" failed`, error);
      throw error;
    });
    log.info(`Connected to "${config.name}" in ${Date.now() - started} ms`);
    if (this.disposed || this.generation(id) !== generation || !this.store.get(id)) {
      await session.close().catch(() => undefined);
      throw new Error(`The connection "${config.name}" was closed or changed while connecting. Try again.`);
    }
    this.sessions.set(id, session);
    this.changed.fire(id);
    return session;
  }
}
