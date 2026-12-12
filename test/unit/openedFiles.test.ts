import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/types';
import type { ConnectionConfig } from '../../src/connections/model';
import { countRows } from '../../src/features/openedFiles/counts';
import { describeOpenError } from '../../src/features/sqliteFiles/errors';
import { classifyFile, notDatabaseMessage } from '../../src/features/sqliteFiles/fileCheck';
import { findFileConnection, newFileConnection, OPENED_FILES_FOLDER } from '../../src/features/openedFiles/match';
import { uniqueFileConnectionName } from '../../src/features/openedFiles/naming';
import { canonicalPath, samePath } from '../../src/features/openedFiles/paths';
import type { RowCount } from '../../src/shared/fileOverviewProtocol';
import { trySymlink } from '../helpers/files';

const MAGIC = new TextEncoder().encode('SQLite format 3\u0000');

describe('classifyFile', () => {
  it('recognises the SQLite header', () => {
    expect(classifyFile(MAGIC, 4096)).toBe('sqlite');
  });

  it('rejects other content and short files', () => {
    expect(classifyFile(new TextEncoder().encode('hello, this is text'), 19)).toBe('notSqlite');
    expect(classifyFile(MAGIC.subarray(0, 10), 10)).toBe('notSqlite');
    const wrongEnd = Uint8Array.from(MAGIC);
    wrongEnd[15] = 32;
    expect(classifyFile(wrongEnd, 4096)).toBe('notSqlite');
  });

  it('reports empty files separately', () => {
    expect(classifyFile(new Uint8Array(0), 0)).toBe('empty');
    expect(notDatabaseMessage('empty')).toMatch(/empty/);
    expect(notDatabaseMessage('notSqlite')).toBe("This file isn't a SQLite database.");
  });
});

describe('uniqueFileConnectionName', () => {
  it('uses the file name, then adds the parent folder, then a number', () => {
    expect(uniqueFileConnectionName('/home/me/data/finance.db', [])).toBe('finance.db');
    expect(uniqueFileConnectionName('/home/me/data/finance.db', ['Finance.DB'])).toBe('finance.db (data)');
    expect(uniqueFileConnectionName('/home/me/data/finance.db', ['finance.db', 'finance.db (data)'])).toBe('finance.db (data 2)');
  });

  it('stays within the name length limit', () => {
    const name = uniqueFileConnectionName(`/x/${'a'.repeat(100)}.db`, []);
    expect(name.length).toBeLessThanOrEqual(64);
  });
});

describe('path matching', () => {
  it('ignores case only on macOS and Windows', () => {
    expect(samePath('/Users/Me/a.db', '/users/me/A.db', 'darwin')).toBe(true);
    expect(samePath('C:\\Data\\a.db', 'c:\\data\\A.DB', 'win32')).toBe(true);
    expect(samePath('/home/me/a.db', '/home/me/A.db', 'linux')).toBe(false);
  });

  it('resolves symbolic links and relative parts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-unit-paths-'));
    const file = join(dir, 'real.db');
    writeFileSync(file, '');
    const link = join(dir, 'link.db');
    if (trySymlink(file, link)) expect(canonicalPath(link)).toBe(canonicalPath(file));
    expect(canonicalPath(join(dir, 'sub', '..', 'real.db'))).toBe(canonicalPath(file));
  });

  it('finds the SQLite connection for the same file and creates a new one otherwise', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-unit-match-'));
    const file = join(dir, 'shop.db');
    writeFileSync(file, '');
    const config = newFileConnection('sqlite', canonicalPath(file), ['shop.db']);
    expect(config).toMatchObject({ dialect: 'sqlite', name: `shop.db (${dir.split(/[\\/]/).pop()})`, environment: 'none', readOnly: false, folder: OPENED_FILES_FOLDER });
    expect(findFileConnection([config], 'duckdb', canonicalPath(file), 'linux')).toBeUndefined();
    expect(newFileConnection('duckdb', canonicalPath(file), [], true)).toMatchObject({ dialect: 'duckdb', name: 'shop.db', readOnly: true });
    const other: ConnectionConfig = { ...config, id: 'pg', dialect: 'postgres', filePath: '' };
    expect(findFileConnection([other, config], 'sqlite', canonicalPath(file), 'linux')?.id).toBe(config.id);
    expect(findFileConnection([other, config], 'sqlite', canonicalPath(join(dir, 'other.db')), 'linux')).toBeUndefined();
  });
});

describe('describeOpenError', () => {
  it('explains permission, lock and damage errors and keeps the original text', () => {
    const denied = Object.assign(new Error('EACCES: permission denied, open x'), { code: 'EACCES' });
    expect(describeOpenError(denied)).toEqual({ message: "Data Studio doesn't have permission to read this file.", detail: denied.message });
    expect(describeOpenError(new Error('database is locked')).message).toMatch(/locked/);
    expect(describeOpenError(new Error('/x.db is not a SQLite database (file is not a database)')).message).toMatch(/damaged/);
    expect(describeOpenError('boom')).toEqual({ message: 'The database could not be opened.', detail: 'boom' });
  });
});

describe('countRows', () => {
  const objects = [
    { id: 'a', schema: 'main', name: 'a', kind: 'table' as const },
    { id: 'b', schema: 'main', name: 'b', kind: 'table' as const },
    { id: 'c', schema: 'main', name: 'c', kind: 'view' as const },
  ];
  const adapter = (fail: string): DatabaseAdapter =>
    ({
      dialect: 'sqlite',
      query: async (sql: string) => {
        if (sql.includes(`"${fail}"`) || sql.endsWith(` ${fail}`)) throw new Error('no such table');
        return { rows: [[7]] };
      },
    }) as unknown as DatabaseAdapter;

  it('counts each object and reports failures without stopping', async () => {
    const seen: [string, RowCount][] = [];
    await countRows(adapter('b'), objects, { cancelled: () => false, onCount: (n, c) => void seen.push([n, c]) });
    expect(seen).toEqual([
      ['a', { status: 'done', rows: 7 }],
      ['b', { status: 'failed', message: 'no such table' }],
      ['c', { status: 'done', rows: 7 }],
    ]);
  });

  it('skips the rest once the time budget is spent, and stops when cancelled', async () => {
    let clock = 0;
    const seen: [string, RowCount][] = [];
    await countRows(adapter('x'), objects, {
      budgetMs: 10,
      now: () => (clock += 6),
      cancelled: () => false,
      onCount: (n, c) => void seen.push([n, c]),
    });
    expect(seen.map(([n, c]) => `${n}:${c.status}`)).toEqual(['a:done', 'b:skipped', 'c:skipped']);
    const none: string[] = [];
    await countRows(adapter('x'), objects, { cancelled: () => true, onCount: (n) => void none.push(n) });
    expect(none).toEqual([]);
  });
});
