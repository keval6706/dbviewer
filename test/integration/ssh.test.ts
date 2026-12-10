/**
 * Connects to the Postgres container through the SSH container from docker-compose.test.yml.
 * Inside the compose network Postgres is reachable as postgres:5432.
 */
import { describe, expect, it } from 'vitest';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { openSshTunnel } from '../../src/ssh/tunnel';

const trustAll = async () => true;

const ssh = { host: '127.0.0.1', port: 52222, user: 'ds_test', auth: 'password' as const, privateKeyPath: '' };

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
