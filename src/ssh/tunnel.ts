import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { homedir } from 'node:os';
import { Client, type ConnectConfig } from 'ssh2';
import type { SshConfig } from '../connections/model';
import type { NetworkTarget } from '../adapters/types';

/**
 * Decides whether to trust the SSH server's host key, given its OpenSSH-style
 * SHA256 fingerprint. Returning false aborts the connection before any password is sent.
 */
export type HostKeyVerifier = (host: string, port: number, fingerprint: string) => Promise<boolean>;

export function fingerprintOf(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

export interface SshTunnel {
  /** Local address the database driver should connect to. */
  readonly local: NetworkTarget;
  close(): Promise<void>;
}

function expandHome(path: string): string {
  return path.startsWith('~/') ? `${homedir()}${path.slice(1)}` : path;
}

async function buildAuth(ssh: SshConfig, secret: string): Promise<Partial<ConnectConfig>> {
  if (ssh.auth === 'privateKey') {
    const privateKey = await readFile(expandHome(ssh.privateKeyPath)).catch((error: unknown) => {
      throw new Error(`Cannot read SSH private key ${ssh.privateKeyPath}: ${(error as Error).message}`);
    });
    return { privateKey, passphrase: secret || undefined };
  }
  return { password: secret };
}

function connectClient(client: Client, config: ConnectConfig, rejected: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) =>
      reject(
        rejected()
          ? new Error(`SSH host key for ${config.host} was not trusted, so no credentials were sent.`)
          : new Error(`SSH connection to ${config.host} failed: ${error.message}`),
      );
    client.once('ready', () => {
      client.off('error', onError);
      resolve();
    });
    client.once('error', onError);
    client.connect(config);
  });
}

function listen(server: Server): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    // Port 0 lets the OS pick a free port; bind to loopback only so nothing else can use the tunnel.
    server.listen(0, '127.0.0.1', () => resolve(server.address() as AddressInfo));
  });
}

/**
 * Opens an SSH connection and a local TCP server that forwards each socket
 * to `remote` through the SSH host.
 */
export async function openSshTunnel(
  ssh: SshConfig,
  secret: string,
  remote: NetworkTarget,
  verifyHost: HostKeyVerifier,
): Promise<SshTunnel> {
  const client = new Client();
  let hostKeyRejected = false;
  await connectClient(
    client,
    {
      host: ssh.host,
      port: ssh.port,
      username: ssh.user,
      // Long enough for the user to read the trust prompt on first connect.
      readyTimeout: 60_000,
      keepaliveInterval: 15_000,
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        verifyHost(ssh.host, ssh.port, fingerprintOf(key)).then(
          (trusted) => {
            hostKeyRejected = !trusted;
            verify(trusted);
          },
          () => {
            hostKeyRejected = true;
            verify(false);
          },
        );
      },
      ...(await buildAuth(ssh, secret)),
    },
    () => hostKeyRejected,
  );

  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    client.forwardOut('127.0.0.1', socket.localPort ?? 0, remote.host, remote.port, (error, stream) => {
      if (error) {
        socket.destroy(error);
        return;
      }
      socket.pipe(stream).pipe(socket);
      stream.on('error', () => socket.destroy());
      socket.on('error', () => stream.destroy());
    });
  });
  // Losing the SSH link must close local sockets so the driver reports a clear error.
  client.on('error', () => sockets.forEach((s) => s.destroy()));
  client.on('close', () => sockets.forEach((s) => s.destroy()));

  let address: AddressInfo;
  try {
    address = await listen(server);
  } catch (error) {
    client.end();
    throw error;
  }

  return {
    local: { host: '127.0.0.1', port: address.port },
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((s) => s.destroy());
        server.close(() => resolve());
        client.end();
      }),
  };
}
