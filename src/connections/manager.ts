import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../adapters/types';
import type { HostKeyVerifier } from '../ssh/tunnel';
import { isEngineDeclined } from '../util/errors';
import { log } from '../util/log';
import { describeConnection, type ConnectionConfig } from './model';
import { openSession, type Session } from './session';
import type { ConnectionStore } from './store';

/** Postgres needs one session per database; other dialects have exactly one, under the empty name. */
export function effectiveDatabase(config: ConnectionConfig, database?: string): string {
  if (config.dialect !== 'postgres') {
    return '';
  }
  return database || config.database || 'postgres';
}

function sessionKey(id: string, database: string, channel = ''): string {
  return `${id}\u0000${database}\u0000${channel}`;
}

/**
 * Owns live sessions. Connects lazily, reconnects when a connection has dropped,
 * and notifies listeners when the set changes. A PostgreSQL connection can have one
 * session per database on the server.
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

  /** True when any database of the connection has a live session. */
  isConnected(id: string): boolean {
    return this.sessionsOf(id).some(([, session]) => session.adapter.isAlive());
  }

  /**
   * Returns the adapter for a connection (and database, for PostgreSQL), connecting first if needed.
   * A `channel` gets its own session, e.g. for an editor holding a transaction open.
   */
  async adapter(id: string, database?: string, channel?: string): Promise<DatabaseAdapter> {
    const config = this.config(id);
    const db = effectiveDatabase(config, database);
    const key = sessionKey(id, db, channel);
    const existing = this.sessions.get(key);
    if (existing?.adapter.isAlive()) {
      return existing.adapter;
    }
    if (existing) {
      // The connection dropped: close its tunnel and connect again.
      log.warn(`Connection "${config.name}"${db ? ` (${db})` : ''} dropped; reconnecting`);
      this.sessions.delete(key);
      await existing.close().catch(() => undefined);
    }
    let attempt = this.pending.get(key);
    if (!attempt) {
      attempt = this.open(id, db, key).finally(() => this.pending.delete(key));
      this.pending.set(key, attempt);
    }
    return (await attempt).adapter;
  }

  /** Closes every session of the connection. */
  async disconnect(id: string): Promise<void> {
    this.generations.set(id, this.generation(id) + 1);
    const sessions = this.sessionsOf(id);
    for (const [key] of sessions) {
      this.sessions.delete(key);
    }
    if (sessions.length) {
      log.info(`Disconnected from "${this.store.get(id)?.name ?? id}"`);
    }
    await Promise.all(
      sessions.map(([, session]) =>
        session.close().catch((error: unknown) => log.warn(`Closing "${id}" failed: ${String(error)}`)),
      ),
    );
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
    const ids = new Set([...this.sessions.keys(), ...this.pending.keys()].map((key) => key.split('\u0000')[0]));
    await Promise.all([...ids].map((id) => this.disconnect(id)));
    this.changed.dispose();
  }

  private sessionsOf(id: string): [string, Session][] {
    const prefix = `${id}\u0000`;
    return [...this.sessions].filter(([key]) => key.startsWith(prefix));
  }

  private generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }

  /** True when the channel's own session is still connected. */
  isChannelAlive(id: string, database: string | undefined, channel: string): boolean {
    const config = this.store.get(id);
    return config ? (this.sessions.get(sessionKey(id, effectiveDatabase(config, database), channel))?.adapter.isAlive() ?? false) : false;
  }

  /** Closes one channel's session, leaving the connection's other sessions open. */
  async closeChannel(id: string, database: string | undefined, channel: string): Promise<void> {
    const config = this.store.get(id);
    if (!config) return;
    const key = sessionKey(id, effectiveDatabase(config, database), channel);
    const session = this.sessions.get(key);
    this.sessions.delete(key);
    await session?.close().catch((error: unknown) => log.warn(`Closing a session of "${config.name}" failed: ${String(error)}`));
    this.changed.fire(id);
  }

  /**
   * Closes every session (all channels) of one PostgreSQL database of the connection, e.g. before
   * renaming or dropping it. Listeners are not notified, so the tree does not reconnect in between;
   * the caller refreshes afterwards.
   */
  async closeDatabaseSessions(id: string, database: string): Promise<void> {
    const prefix = `${id}\u0000${database}\u0000`;
    const sessions = [...this.sessions].filter(([key]) => key.startsWith(prefix));
    for (const [key] of sessions) {
      this.sessions.delete(key);
    }
    await Promise.all(sessions.map(([, session]) => session.close().catch((error: unknown) => log.warn(`Closing a session of "${id}" failed: ${String(error)}`))));
  }

  private async open(id: string, database: string, key: string): Promise<Session> {
    const generation = this.generation(id);
    const saved = this.config(id);
    const config = database ? { ...saved, database } : saved;
    const secrets = await this.store.getSecrets(id);
    const started = Date.now();
    log.info(`Connecting to "${config.name}" (${describeConnection(config)})`);
    const session = await Promise.resolve(
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Connecting to ${config.name}${database ? ` / ${database}` : ''}…` },
        () => openSession(config, secrets, { wasmPath: this.wasmPath, verifyHost: this.verifyHost }),
      ),
    ).catch((error: unknown) => {
      if (isEngineDeclined(error)) log.info(`Not connected to "${config.name}": DuckDB is not installed`);
      else log.error(`Connecting to "${config.name}" failed`, error);
      throw error;
    });
    log.info(`Connected to "${config.name}"${database ? ` / ${database}` : ''} in ${Date.now() - started} ms`);
    if (this.disposed || this.generation(id) !== generation || !this.store.get(id)) {
      await session.close().catch(() => undefined);
      throw new Error(`The connection "${config.name}" was closed or changed while connecting. Try again.`);
    }
    this.sessions.set(key, session);
    this.changed.fire(id);
    return session;
  }
}
