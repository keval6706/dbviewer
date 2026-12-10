import { describe, expect, it } from 'vitest';
import {
  detectPgDumpFormat,
  displayCommand,
  mysqlDefaultsFile,
  mysqldumpArgs,
  mysqlRestoreArgs,
  optionFileValue,
  pgDumpArgs,
  pgEnvironment,
  pgRestoreArgs,
  psqlRestoreArgs,
  safePgDatabase,
  safeValue,
} from '../../src/features/backup/args';
import { lineSplitter } from '../../src/features/backup/process';
import { parseBackupRequest, parseRestoreRequest } from '../../src/features/backup/validate';
import type { MysqlBackupOptions, PgBackupOptions, RestoreOptions } from '../../src/shared/backupProtocol';

const endpoint = { host: 'db.example.com', port: 5432, user: 'ann' };
const PG: PgBackupOptions = {
  kind: 'postgres',
  format: 'custom',
  content: 'all',
  includeSchemas: [],
  excludeSchemas: [],
  includeTables: [],
  excludeTables: [],
  noOwner: false,
  clean: false,
  ifExists: false,
};
const MY: MysqlBackupOptions = { kind: 'mysql', singleTransaction: true, routines: true, triggers: true, events: false, noData: false, tables: [] };
const RESTORE: RestoreOptions = { pgFormat: 'auto', clean: true, ifExists: true, noOwner: true, singleTransaction: true };

describe('pg_dump arguments', () => {
  it('passes every value as its own --name=value element and never a password', () => {
    const args = pgDumpArgs(endpoint, 'shop', PG, '/tmp/shop.dump');
    expect(args).toEqual([
      '--host=db.example.com',
      '--port=5432',
      '--username=ann',
      '--dbname=shop',
      '--no-password',
      '--format=custom',
      '--file=/tmp/shop.dump',
      '--verbose',
    ]);
    expect(args.join(' ')).not.toMatch(/password=/i);
  });

  it('adds content, schema and table filters and owner options', () => {
    const args = pgDumpArgs(endpoint, 'shop', {
      ...PG,
      format: 'plain',
      content: 'schema',
      includeSchemas: ['sales', 'my schema'],
      excludeSchemas: ['tmp'],
      includeTables: ['sales.*'],
      excludeTables: ['sales.log'],
      noOwner: true,
      clean: true,
      ifExists: true,
    }, '/tmp/x.sql');
    expect(args).toEqual(expect.arrayContaining([
      '--schema-only',
      '--schema=sales',
      '--schema=my schema',
      '--exclude-schema=tmp',
      '--table=sales.*',
      '--exclude-table=sales.log',
      '--no-owner',
      '--clean',
      '--if-exists',
    ]));
  });

  it('ignores clean for archive formats and if-exists without clean', () => {
    expect(pgDumpArgs(endpoint, 'shop', { ...PG, clean: true, ifExists: true }, '/tmp/x')).not.toContain('--clean');
    expect(pgDumpArgs(endpoint, 'shop', { ...PG, format: 'plain', ifExists: true }, '/tmp/x')).not.toContain('--if-exists');
    expect(pgDumpArgs(endpoint, 'shop', { ...PG, content: 'data' }, '/tmp/x')).toContain('--data-only');
  });

  it('rejects values that a tool could read as flags or connection strings', () => {
    expect(() => pgDumpArgs(endpoint, 'shop', { ...PG, includeTables: ['--file=/etc/passwd'] }, '/tmp/x')).toThrow(/must not start with "-"/);
    expect(() => pgDumpArgs(endpoint, '-shop', PG, '/tmp/x')).toThrow(/must not start with "-"/);
    expect(() => pgDumpArgs(endpoint, 'host=evil dbname=x', PG, '/tmp/x')).toThrow(/connection string|"="/);
    expect(() => safePgDatabase('postgresql://evil/db')).toThrow();
    expect(() => pgDumpArgs(endpoint, 'shop', PG, 'relative.dump')).toThrow(/full path/);
    expect(() => pgDumpArgs(endpoint, 'shop', { ...PG, excludeSchemas: ['a\nb'] }, '/tmp/x')).toThrow(/control characters/);
    expect(() => pgDumpArgs({ ...endpoint, port: 70000 }, 'shop', PG, '/tmp/x')).toThrow(/port/);
    expect(() => safeValue('Table', '')).toThrow(/empty/);
  });
});

describe('restore arguments', () => {
  it('builds pg_restore with the archive as the last element', () => {
    const args = pgRestoreArgs(endpoint, 'shop', RESTORE, '/tmp/shop.dump');
    expect(args.slice(-1)).toEqual(['/tmp/shop.dump']);
    expect(args).toEqual(expect.arrayContaining(['--exit-on-error', '--clean', '--if-exists', '--no-owner', '--single-transaction']));
  });

  it('builds psql that ignores psqlrc and stops on the first error', () => {
    const args = psqlRestoreArgs(endpoint, 'shop', RESTORE, '/tmp/shop.sql');
    expect(args).toEqual(expect.arrayContaining(['--no-psqlrc', '--set=ON_ERROR_STOP=1', '--single-transaction', '--file=/tmp/shop.sql']));
  });

  it('feeds mysql from stdin, so the file name is not an argument', () => {
    const args = mysqlRestoreArgs('/tmp/d/client.cnf', { ...endpoint, port: 3306 }, 'shop');
    expect(args[0]).toBe('--defaults-extra-file=/tmp/d/client.cnf');
    expect(args).toContain('--database=shop');
    expect(args).toContain('--protocol=TCP');
  });
});

describe('mysqldump arguments', () => {
  it('puts the defaults file first and database and tables last', () => {
    const args = mysqldumpArgs('/tmp/d/client.cnf', { ...endpoint, port: 3306 }, 'shop', { ...MY, tables: ['orders', 'items'] }, '/tmp/shop.sql');
    expect(args[0]).toBe('--defaults-extra-file=/tmp/d/client.cnf');
    expect(args.slice(-3)).toEqual(['shop', 'orders', 'items']);
    expect(args).toEqual(expect.arrayContaining(['--single-transaction', '--routines', '--triggers', '--result-file=/tmp/shop.sql']));
  });

  it('maps unchecked options to their opposites or leaves them out', () => {
    const args = mysqldumpArgs('/tmp/c.cnf', endpoint, 'shop', { ...MY, singleTransaction: false, routines: false, triggers: false, events: true, noData: true }, '/tmp/x.sql');
    expect(args).toContain('--skip-triggers');
    expect(args).toContain('--events');
    expect(args).toContain('--no-data');
    expect(args).not.toContain('--routines');
  });

  it('rejects a table name that would become an option', () => {
    expect(() => mysqldumpArgs('/tmp/c.cnf', endpoint, 'shop', { ...MY, tables: ['--all-databases'] }, '/tmp/x.sql')).toThrow(/must not start with "-"/);
  });
});

describe('credentials', () => {
  it('escapes passwords for MySQL option files', () => {
    expect(optionFileValue('pa"ss\\word')).toBe('"pa\\"ss\\\\word"');
    expect(() => optionFileValue('a\nb')).toThrow(/line break/);
    expect(mysqlDefaultsFile('pw', false, true)).toBe('[client]\npassword="pw"\n');
    expect(mysqlDefaultsFile('pw', true, true)).toContain('loose-ssl-mode=VERIFY_IDENTITY');
    expect(mysqlDefaultsFile('pw', true, false)).toContain('loose-ssl-mode=REQUIRED');
  });

  it('maps TLS settings to PGSSLMODE', () => {
    expect(pgEnvironment('pw', true, true)).toMatchObject({ PGPASSWORD: 'pw', PGSSLMODE: 'verify-full' });
    expect(pgEnvironment('pw', true, false).PGSSLMODE).toBe('require');
    expect(pgEnvironment('pw', false, true).PGSSLMODE).toBe('disable');
  });

  it('quotes the displayed command line', () => {
    expect(displayCommand('pg_dump', ['--schema=my schema', '--file=/tmp/a'])).toBe("pg_dump '--schema=my schema' --file=/tmp/a");
  });
});

describe('dump format detection', () => {
  const bytes = (text: string, at = 0) => {
    const b = new Uint8Array(512);
    b.set(new TextEncoder().encode(text), at);
    return b;
  };
  it('recognises custom and tar archives, directories and plain SQL', () => {
    expect(detectPgDumpFormat(bytes('PGDMP'), false)).toBe('archive');
    expect(detectPgDumpFormat(bytes('ustar', 257), false)).toBe('archive');
    expect(detectPgDumpFormat(new Uint8Array(0), true)).toBe('archive');
    expect(detectPgDumpFormat(bytes('--\n-- PostgreSQL database dump'), false)).toBe('plain');
  });
});

describe('request validation', () => {
  it('accepts well-formed requests that match the dialect', () => {
    expect(parseBackupRequest({ database: 'shop', outputPath: '/tmp/x', options: PG }, 'postgres').options).toEqual(PG);
    expect(parseRestoreRequest({ database: 'shop', inputPath: '/tmp/x', options: RESTORE }).inputPath).toBe('/tmp/x');
  });

  it('rejects wrong shapes and options for another dialect', () => {
    expect(() => parseBackupRequest({ database: 'shop', outputPath: '/tmp/x', options: MY }, 'postgres')).toThrow(/do not match/);
    expect(() => parseBackupRequest({ database: 'shop', outputPath: '', options: PG }, 'postgres')).toThrow(/Invalid backup settings/);
    expect(() => parseBackupRequest({ database: 'shop', outputPath: '/x', options: { ...PG, format: 'zip' } }, 'postgres')).toThrow();
    expect(() => parseRestoreRequest({ database: 'shop', inputPath: '/x', options: { ...RESTORE, clean: 'yes' } })).toThrow();
  });
});

describe('lineSplitter', () => {
  it('emits complete lines and keeps partial ones until flushed', () => {
    const seen: string[] = [];
    const split = lineSplitter((lines) => seen.push(...lines));
    split.push('pg_dump: reading');
    split.push(' schemas\r\npg_dump: done\n\npartial');
    expect(seen).toEqual(['pg_dump: reading schemas', 'pg_dump: done']);
    split.flush();
    expect(seen).toEqual(['pg_dump: reading schemas', 'pg_dump: done', 'partial']);
  });
});
