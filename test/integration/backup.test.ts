/**
 * Backup and restore against the Postgres container (skipped when pg_dump is not installed) and SQLite files.
 * Tool paths can be overridden with DS_PG_DUMP, DS_PG_RESTORE and DS_PSQL.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { ConnectionConfig } from '../../src/connections/model';
import { runBackup, runRestore, type JobDeps, type ToolPaths } from '../../src/features/backup/jobs';
import { toolVersion } from '../../src/features/backup/process';
import type { PgBackupOptions, RestoreOptions } from '../../src/shared/backupProtocol';
import { PG } from './targets';

const dir = mkdtempSync(join(tmpdir(), 'data-studio-backup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TOOLS: ToolPaths = {
  pgDump: process.env.DS_PG_DUMP ?? 'pg_dump',
  pgRestore: process.env.DS_PG_RESTORE ?? 'pg_restore',
  psql: process.env.DS_PSQL ?? 'psql',
  mysqldump: 'mysqldump',
  mysql: 'mysql',
};

function deps(tools: ToolPaths = TOOLS, controller = new AbortController()): JobDeps & { lines: string[]; commands: string[] } {
  const lines: string[] = [];
  const commands: string[] = [];
  return {
    tools,
    secrets: { password: PG.password, sshSecret: '' },
    verifyHost: async () => false,
    onStart: (c) => commands.push(c),
    onLines: (l) => lines.push(...l),
    signal: controller.signal,
    lines,
    commands,
  };
}

const PG_CONFIG: ConnectionConfig = {
  id: 'pg', name: 'Test PG', dialect: 'postgres', host: PG.host, port: PG.port, user: PG.user, database: PG.database,
  ssl: false, sslVerify: true, filePath: '', ssh: null, environment: 'none', readOnly: false,
};

const DUMP: PgBackupOptions = {
  kind: 'postgres', format: 'custom', content: 'all', includeSchemas: [], excludeSchemas: [],
  includeTables: ['public.ds_backup_items'], excludeTables: [], noOwner: true, clean: false, ifExists: false,
};
const RESTORE: RestoreOptions = { pgFormat: 'auto', clean: false, ifExists: false, noOwner: true, singleTransaction: true };

describe('missing tools', () => {
  it('explains how to fix a tool that cannot be found', async () => {
    const d = deps({ ...TOOLS, pgDump: join(dir, 'no-such-pg_dump') });
    const result = await runBackup(PG_CONFIG, { database: 'ds_test', outputPath: join(dir, 'x.dump'), options: DUMP }, d);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/was not found.*Settings/);
    expect(d.commands[0]).not.toContain(PG.password);
  });
});

const pgDumpAvailable = await toolVersion(TOOLS.pgDump).then(() => true, () => false);

describe.skipIf(!pgDumpAvailable)('PostgreSQL pg_dump / restore', () => {
  let adapter: PostgresAdapter;
  const count = async () => Number((await adapter.query('SELECT count(*) FROM ds_backup_items', [], { maxRows: 1 })).rows[0][0]);

  beforeAll(async () => {
    adapter = new PostgresAdapter(PG);
    await adapter.connect();
    await adapter.query('DROP TABLE IF EXISTS ds_backup_items', [], { maxRows: 1 });
    await adapter.query('CREATE TABLE ds_backup_items (id int PRIMARY KEY, name text)', [], { maxRows: 1 });
    await adapter.query("INSERT INTO ds_backup_items SELECT g, 'item ' || g FROM generate_series(1, 50) g", [], { maxRows: 1 });
  });

  afterAll(async () => {
    await adapter.query('DROP TABLE IF EXISTS ds_backup_items', [], { maxRows: 1 }).catch(() => undefined);
    await adapter.close();
  });

  it('dumps a custom archive and restores it with pg_restore', async () => {
    const out = join(dir, 'items.dump');
    const d = deps();
    const backup = await runBackup(PG_CONFIG, { database: 'ds_test', outputPath: out, options: DUMP }, d);
    expect(backup, d.lines.join('\n')).toMatchObject({ ok: true, exitCode: 0 });
    expect(readFileSync(out).subarray(0, 5).toString()).toBe('PGDMP');
    expect(d.commands[0]).not.toContain(PG.password);
    expect(d.lines.join('\n')).toMatch(/pg_dump/);

    await adapter.query('DROP TABLE ds_backup_items', [], { maxRows: 1 });
    const r = deps();
    const restored = await runRestore(PG_CONFIG, { database: 'ds_test', inputPath: out, options: RESTORE }, r);
    expect(restored, r.lines.join('\n')).toMatchObject({ ok: true });
    expect(r.commands[0]).toContain(TOOLS.pgRestore);
    expect(await count()).toBe(50);
  });

  it('dumps plain SQL with clean and restores it with psql', async () => {
    const out = join(dir, 'items.sql');
    const options: PgBackupOptions = { ...DUMP, format: 'plain', clean: true, ifExists: true };
    const backup = await runBackup(PG_CONFIG, { database: 'ds_test', outputPath: out, options }, deps());
    expect(backup.ok).toBe(true);
    expect(readFileSync(out, 'utf8')).toMatch(/DROP TABLE IF EXISTS public\.ds_backup_items/);

    await adapter.query('DELETE FROM ds_backup_items WHERE id > 10', [], { maxRows: 1 });
    const r = deps();
    const restored = await runRestore(PG_CONFIG, { database: 'ds_test', inputPath: out, options: RESTORE }, r);
    expect(restored, r.lines.join('\n')).toMatchObject({ ok: true });
    expect(r.commands[0]).toContain(TOOLS.psql);
    expect(await count()).toBe(50);
  });

  it('reports a failed restore and removes a failed dump', async () => {
    const bad = join(dir, 'bad.sql');
    writeFileSync(bad, 'SELECT * FROM ds_backup_no_such_table;\n');
    const restored = await runRestore(PG_CONFIG, { database: 'ds_test', inputPath: bad, options: RESTORE }, deps());
    expect(restored.ok).toBe(false);
    expect(restored.exitCode).not.toBe(0);

    const out = join(dir, 'failed.dump');
    const failed = await runBackup(PG_CONFIG, { database: 'ds_backup_no_such_db', outputPath: out, options: DUMP }, deps());
    expect(failed.ok).toBe(false);
    expect(existsSync(out)).toBe(false);
  });
});

describe('SQLite file backup and restore', () => {
  const wasmPath = resolve('node_modules/sql.js/dist/sql-wasm.wasm');
  const filePath = join(dir, 'app.db');
  const config: ConnectionConfig = { ...PG_CONFIG, id: 'lite', dialect: 'sqlite', host: '', port: 0, user: '', database: '', filePath };

  async function rows(): Promise<unknown[]> {
    const adapter = new SqliteAdapter({ filePath, wasmPath });
    await adapter.connect();
    const result = await adapter.query('SELECT name FROM t ORDER BY name', [], { maxRows: 100 });
    await adapter.close();
    return result.rows.map((r) => r[0]);
  }

  it('copies the file, then puts it back and keeps the replaced file', async () => {
    writeFileSync(filePath, '');
    const adapter = new SqliteAdapter({ filePath, wasmPath });
    await adapter.connect();
    await adapter.query('CREATE TABLE t (name TEXT)', [], { maxRows: 1 });
    await adapter.query("INSERT INTO t VALUES ('before')", [], { maxRows: 1 });
    await adapter.close();

    const backupPath = join(dir, 'app-backup.db');
    const backup = await runBackup(config, { database: '', outputPath: backupPath, options: { kind: 'sqlite' } }, deps());
    expect(backup.ok).toBe(true);

    const writer = new SqliteAdapter({ filePath, wasmPath });
    await writer.connect();
    await writer.query("INSERT INTO t VALUES ('after')", [], { maxRows: 1 });
    await writer.close();
    expect(await rows()).toEqual(['after', 'before']);

    const restored = await runRestore(config, { database: '', inputPath: backupPath, options: RESTORE }, deps());
    expect(restored.ok).toBe(true);
    expect(await rows()).toEqual(['before']);
    const kept = /kept as (.+)\.$/.exec(restored.message)?.[1] ?? '';
    expect(existsSync(kept)).toBe(true);
  });

  it('refuses a file that is not SQLite, the database itself, or a database with a pending WAL', async () => {
    const text = join(dir, 'notes.txt');
    writeFileSync(text, 'hello');
    expect((await runRestore(config, { database: '', inputPath: text, options: RESTORE }, deps())).message).toMatch(/not a SQLite database/);
    expect((await runBackup(config, { database: '', outputPath: filePath, options: { kind: 'sqlite' } }, deps())).message).toMatch(/other than the database/);
    writeFileSync(`${filePath}-wal`, '');
    const blocked = await runRestore(config, { database: '', inputPath: join(dir, 'app-backup.db'), options: RESTORE }, deps());
    expect(blocked.message).toMatch(/WAL/);
    rmSync(`${filePath}-wal`);
  });
});
