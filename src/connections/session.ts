import { DuckDbAdapter } from '../adapters/duckdb/adapter';
import { MysqlAdapter } from '../adapters/mysql';
import { SerializedAdapter } from '../adapters/serialized';
import { PostgresAdapter } from '../adapters/postgres';
import { SqliteAdapter } from '../adapters/sqlite';
import type { DatabaseAdapter, NetworkTarget } from '../adapters/types';
import { assertNever, isFileDialect } from '../shared/dialects';
import { openSshTunnel, type HostKeyVerifier, type SshTunnel } from '../ssh/tunnel';
import type { ConnectionConfig, ConnectionSecrets } from './model';

/** A connected adapter plus the tunnel it runs through, closed together. */
export interface Session {
  readonly config: ConnectionConfig;
  readonly adapter: DatabaseAdapter;
  close(): Promise<void>;
}

export interface SessionDeps {
  readonly wasmPath: string;
  readonly verifyHost: HostKeyVerifier;
  readonly openTunnel?: typeof openSshTunnel;
}

function createAdapter(
  config: ConnectionConfig,
  secrets: ConnectionSecrets,
  target: NetworkTarget,
  wasmPath: string,
): DatabaseAdapter {
  const network = {
    host: target.host,
    port: target.port,
    user: config.user,
    password: secrets.password,
    database: config.database,
    ssl: config.ssl,
    sslVerify: config.sslVerify,
    readOnly: config.readOnly,
  };
  switch (config.dialect) {
    case 'postgres':
      return new PostgresAdapter(network);
    case 'mysql':
      return new MysqlAdapter(network);
    case 'sqlite':
      return new SqliteAdapter({ filePath: config.filePath, wasmPath, readOnly: config.readOnly });
    case 'duckdb':
      return new DuckDbAdapter({ filePath: config.filePath, readOnly: config.readOnly });
    default:
      return assertNever(config.dialect);
  }
}

/** Opens the SSH tunnel (if any) and connects; cleans up the tunnel when connecting fails. */
export async function openSession(
  config: ConnectionConfig,
  secrets: ConnectionSecrets,
  deps: SessionDeps,
): Promise<Session> {
  const openTunnel = deps.openTunnel ?? openSshTunnel;
  let tunnel: SshTunnel | undefined;
  let target: NetworkTarget = { host: config.host, port: config.port };
  if (config.ssh && !isFileDialect(config.dialect)) {
    tunnel = await openTunnel(config.ssh, secrets.sshSecret, target, deps.verifyHost);
    target = tunnel.local;
  }
  const adapter = new SerializedAdapter(createAdapter(config, secrets, target, deps.wasmPath));
  try {
    await adapter.connect();
  } catch (error) {
    const refusal = tunnel?.refusal();
    await tunnel?.close();
    throw refusal ?? error;
  }
  return {
    config,
    adapter,
    close: async () => {
      try {
        await adapter.close();
      } finally {
        await tunnel?.close();
      }
    },
  };
}
