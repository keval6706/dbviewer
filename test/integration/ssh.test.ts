/**
 * Connects to the Postgres container through the SSH container from docker-compose.test.yml.
 * Inside the compose network Postgres is reachable as postgres:5432.
 */
import { describe, expect, it } from 'vitest';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { openSshTunnel } from '../../src/ssh/tunnel';
import { openSession } from '../../src/connections/session';
import type { ConnectionConfig } from '../../src/connections/model';

const trustAll = async () => true;

const ssh = { host: '127.0.0.1', port: 52222, user: 'ds_test', auth: 'password' as const, privateKeyPath: '' };

const postgresConfig: ConnectionConfig = {
  id: 'ssh-test',
  name: 'SSH test',
  dialect: 'postgres',
  host: 'postgres',
  port: 5432,
  user: 'ds_test',
  database: 'ds_test',
  ssl: false,
  sslVerify: true,
  filePath: '',
  ssh,
  environment: 'none',
  readOnly: false,
};

describe('SSH tunnel', () => {
  it('forwards a Postgres connection through the SSH host', async () => {
    const tunnel = await openSshTunnel(ssh, 'ds_test_pw', { host: 'postgres', port: 5432 }, trustAll);
    try {
      expect(tunnel.local.host).toBe('127.0.0.1');
      const adapter = new PostgresAdapter({
        ...tunnel.local,
        user: 'ds_test',
        password: 'ds_test_pw',
        database: 'ds_test',
        ssl: false, sslVerify: true,
      });
      await adapter.connect();
      const result = await adapter.query('SELECT 41 + 1 AS answer', [], { maxRows: 10 });
      expect(result.rows).toEqual([[42]]);
      await adapter.close();
    } finally {
      await tunnel.close();
    }
  });

  it('says the SSH server refused the tunnel when forwarding is not allowed', async () => {
    // The test server only allows tunnels to postgres:5432 (test/fixtures/sshd_config.d).
    const session = openSession(
      { ...postgresConfig, host: 'mysql', port: 3306, ssh },
      { password: 'ds_test_pw', sshSecret: 'ds_test_pw' },
      { wasmPath: '', verifyHost: trustAll },
    );
    await expect(session).rejects.toThrow(
      /SSH server 127\.0\.0\.1 refused to open a tunnel to mysql:3306 .*AllowTcpForwarding/,
    );
  });

  it('fails with a clear message on a bad password', async () => {
    await expect(openSshTunnel(ssh, 'wrong', { host: 'postgres', port: 5432 }, trustAll)).rejects.toThrow(
      /SSH connection to 127.0.0.1 failed/,
    );
  });

  it('shows the host fingerprint and aborts without sending credentials when it is not trusted', async () => {
    const seen: string[] = [];
    const reject = async (_host: string, _port: number, fingerprint: string) => {
      seen.push(fingerprint);
      return false;
    };
    await expect(openSshTunnel(ssh, 'ds_test_pw', { host: 'postgres', port: 5432 }, reject)).rejects.toThrow(
      /was not trusted, so no credentials were sent/,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });
});
