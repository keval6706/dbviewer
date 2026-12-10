/**
 * Runs the adapter contract against the Postgres and MySQL containers from docker-compose.test.yml.
 * Start them first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { describe, expect, it } from 'vitest';
import { runAdapterContract } from './contract';
import { MY, PG } from './targets';


runAdapterContract({
  name: 'PostgreSQL',
  schema: 'public',
  create: async () => new PostgresAdapter(PG),
  ddl: [
    'DROP VIEW IF EXISTS ds_people_view',
    'DROP TABLE IF EXISTS ds_people',
    'CREATE TABLE ds_people (id integer PRIMARY KEY, name text NOT NULL, score integer)',
    'CREATE VIEW ds_people_view AS SELECT id, name FROM ds_people',
  ],
  teardown: ['DROP VIEW IF EXISTS ds_people_view', 'DROP TABLE IF EXISTS ds_people'],
});

runAdapterContract({
  name: 'MySQL',
  schema: 'ds_test',
  create: async () => new MysqlAdapter(MY),
  ddl: [
    'DROP VIEW IF EXISTS ds_people_view',
    'DROP TABLE IF EXISTS ds_people',
    'CREATE TABLE ds_people (id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, score INT NULL)',
    'CREATE VIEW ds_people_view AS SELECT id, name FROM ds_people',
  ],
  teardown: ['DROP VIEW IF EXISTS ds_people_view', 'DROP TABLE IF EXISTS ds_people'],
});

describe('dropped connections', () => {
  it('marks a Postgres adapter dead when the server ends its session', async () => {
    const victim = new PostgresAdapter(PG);
    const admin = new PostgresAdapter(PG);
    await victim.connect();
    await admin.connect();
    const pid = (await victim.query('SELECT pg_backend_pid()', [], { maxRows: 1 })).rows[0][0];
    await admin.query('SELECT pg_terminate_backend($1)', [pid], { maxRows: 1 });
    await expect(victim.query('SELECT 1', [], { maxRows: 1 })).rejects.toThrow();
    expect(victim.isAlive()).toBe(false);
    await admin.close();
  });

  it('marks a MySQL adapter dead when the server kills its connection', async () => {
    const victim = new MysqlAdapter(MY);
    const admin = new MysqlAdapter(MY);
    await victim.connect();
    await admin.connect();
    const id = (await victim.query('SELECT CONNECTION_ID()', [], { maxRows: 1 })).rows[0][0];
    await admin.query(`KILL ${Number(id)}`, [], { maxRows: 1 });
    await expect(victim.query('SELECT 1', [], { maxRows: 1 })).rejects.toThrow();
    expect(victim.isAlive()).toBe(false);
    await admin.close();
  });
});

describe('MySQL TLS', () => {
  it('connects over TLS and refuses a self-signed certificate when verification is on', async () => {
    const tls = new MysqlAdapter(MY);
    await tls.connect();
    const cipher = await tls.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'", [], { maxRows: 1 });
    expect(String(cipher.rows[0][1])).not.toBe('');
    await tls.close();
    await expect(new MysqlAdapter({ ...MY, sslVerify: true }).connect()).rejects.toThrow(/self[- ]signed|certificate/i);
  });
});
