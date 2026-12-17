/**
 * Backups to a path that already holds one: the dump tool is replaced by a stub that writes to the
 * path it is given, so these run without pg_dump or mysqldump.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionConfig } from '../../src/connections/model';
import type { ToolExit, ToolRun } from '../../src/features/backup/process';
import type { BackupRequest, PgBackupOptions } from '../../src/shared/backupProtocol';
import { removeFolder } from '../helpers/files';

const tool = vi.hoisted(() => ({ exit: { exitCode: 0, cancelled: false } as ToolExit, runs: [] as string[][] }));

vi.mock('../../src/features/backup/process', async (original) => {
  const { mkdirSync: mkdir, writeFileSync: write } = await import('node:fs');
  const { join: joinPath } = await import('node:path');
  return {
    ...(await original<typeof import('../../src/features/backup/process')>()),
    runTool: async (run: ToolRun): Promise<ToolExit> => {
      tool.runs.push([...run.args]);
      const file = run.args.find((arg) => arg.startsWith('--file=') || arg.startsWith('--result-file='))!.split('=').slice(1).join('=');
      if (run.args.includes('--format=directory')) {
        mkdir(file, { recursive: true });
        write(joinPath(file, 'toc.dat'), 'new dump');
      } else {
        write(file, 'new dump');
      }
      return tool.exit;
    },
  };
});

const { runBackup } = await import('../../src/features/backup/jobs');

const root = mkdtempSync(join(tmpdir(), 'ds-backup-jobs-'));
afterAll(() => removeFolder(root));
let count = 0;

const CONFIG: ConnectionConfig = {
  id: 'pg', name: 'PG', dialect: 'postgres', host: 'localhost', port: 5432, user: 'u', database: 'd',
  ssl: false, sslVerify: true, filePath: '', ssh: null, environment: 'none', readOnly: false,
};
const PG: PgBackupOptions = {
  kind: 'postgres', format: 'custom', content: 'all', includeSchemas: [], excludeSchemas: [],
  includeTables: [], excludeTables: [], noOwner: false, clean: false, ifExists: false,
};
const deps = {
  tools: { pgDump: 'pg_dump', pgRestore: 'pg_restore', psql: 'psql', mysqldump: 'mysqldump', mysql: 'mysql' },
  secrets: { password: 'p', sshSecret: '' },
  verifyHost: async () => false,
  onStart: () => undefined,
  onLines: () => undefined,
  signal: new AbortController().signal,
};

function setup(name: string): { dir: string; outputPath: string } {
  const dir = join(root, String((count += 1)));
  mkdirSync(dir);
  return { dir, outputPath: join(dir, name) };
}

beforeEach(() => {
  tool.exit = { exitCode: 0, cancelled: false };
  tool.runs = [];
});

describe('backup over an existing file', () => {
  const failures: [string, ToolExit][] = [
    ['fails', { exitCode: 1, cancelled: false }],
    ['is cancelled', { exitCode: null, cancelled: true }],
  ];

  it.each(failures)('keeps the existing backup when the dump %s', async (_, exit) => {
    const { dir, outputPath } = setup('db.dump');
    writeFileSync(outputPath, 'old dump');
    tool.exit = exit;
    const result = await runBackup(CONFIG, { database: 'd', outputPath, options: PG }, deps);
    expect([result.ok, result.path, readFileSync(outputPath, 'utf8'), readdirSync(dir)]).toEqual([false, outputPath, 'old dump', ['db.dump']]);
  });

  it('gives the tool a temporary path beside the target and replaces the target on success', async () => {
    const { dir, outputPath } = setup('db.dump');
    writeFileSync(outputPath, 'old dump');
    const result = await runBackup(CONFIG, { database: 'd', outputPath, options: PG }, deps);
    const file = tool.runs[0]!.find((arg) => arg.startsWith('--file='))!;
    expect(file).toMatch(/[\\/]\.db\.dump\.[0-9a-f]+\.tmp$/);
    expect(file).not.toBe(`--file=${outputPath}`);
    expect([result.ok, result.path, readFileSync(outputPath, 'utf8'), readdirSync(dir)]).toEqual([true, outputPath, 'new dump', ['db.dump']]);
  });

  it('does the same for mysqldump', async () => {
    const { dir, outputPath } = setup('db.sql');
    writeFileSync(outputPath, 'old dump');
    const config: ConnectionConfig = { ...CONFIG, dialect: 'mysql', port: 3306 };
    const request: BackupRequest = {
      database: 'd', outputPath,
      options: { kind: 'mysql', singleTransaction: true, routines: false, triggers: false, events: false, noData: false, tables: [] },
    };
    tool.exit = { exitCode: 2, cancelled: false };
    expect((await runBackup(config, request, deps)).ok).toBe(false);
    expect([readFileSync(outputPath, 'utf8'), readdirSync(dir)]).toEqual(['old dump', ['db.sql']]);
    tool.exit = { exitCode: 0, cancelled: false };
    expect((await runBackup(config, request, deps)).ok).toBe(true);
    expect([readFileSync(outputPath, 'utf8'), readdirSync(dir)]).toEqual(['new dump', ['db.sql']]);
  });
});

describe('directory-format backup', () => {
  const options: PgBackupOptions = { ...PG, format: 'directory' };

  it('fills a temporary folder and moves it into an empty target folder on success', async () => {
    const { dir, outputPath } = setup('dump');
    mkdirSync(outputPath);
    const result = await runBackup(CONFIG, { database: 'd', outputPath, options }, deps);
    expect([result.ok, readFileSync(join(outputPath, 'toc.dat'), 'utf8'), readdirSync(dir)]).toEqual([true, 'new dump', ['dump']]);
  });

  it('removes the temporary folder when the dump fails', async () => {
    const { dir, outputPath } = setup('dump');
    tool.exit = { exitCode: 1, cancelled: false };
    const result = await runBackup(CONFIG, { database: 'd', outputPath, options }, deps);
    expect([result.ok, readdirSync(dir)]).toEqual([false, []]);
  });

  it('refuses a folder that already holds files, before running the tool', async () => {
    const { outputPath } = setup('dump');
    mkdirSync(outputPath);
    writeFileSync(join(outputPath, 'toc.dat'), 'old dump');
    const result = await runBackup(CONFIG, { database: 'd', outputPath, options }, deps);
    expect([result.ok, result.message, tool.runs.length]).toEqual([false, `${outputPath} is not empty. Choose a new or empty folder.`, 0]);
    expect(readFileSync(join(outputPath, 'toc.dat'), 'utf8')).toBe('old dump');
  });
});
