import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import { runAdapterContract } from './contract';

const dir = mkdtempSync(join(tmpdir(), 'data-studio-'));
const wasmPath = resolve('node_modules/sql.js/dist/sql-wasm.wasm');
const filePath = join(dir, 'contract.db');
writeFileSync(filePath, '');

/** An empty file is a valid, empty SQLite database. */
function newDbFile(name: string): string {
  const path = join(dir, name);
  writeFileSync(path, '');
  return path;
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

runAdapterContract({
  name: 'SQLite',
  schema: 'main',
  create: async () => new SqliteAdapter({ filePath, wasmPath }),
  ddl: [
    'CREATE TABLE ds_people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, score INTEGER)',
    'CREATE VIEW ds_people_view AS SELECT id, name FROM ds_people',
  ],
});

describe('SQLite persistence', () => {
  it('writes changes to disk and reloads them', async () => {
    const path = newDbFile('persist.db');
    const first = new SqliteAdapter({ filePath: path, wasmPath });
    await first.connect();
    await first.query('CREATE TABLE t (a TEXT)', [], { maxRows: 10 });
    await first.query('INSERT INTO t VALUES (?)', ['hello'], { maxRows: 10 });
    await first.close();
    expect(statSync(path).size).toBeGreaterThan(0);

    const second = new SqliteAdapter({ filePath: path, wasmPath });
    await second.connect();
    const result = await second.query('SELECT a FROM t', [], { maxRows: 10 });
    expect(result.rows).toEqual([['hello']]);
    await second.close();
  });

  it('refuses to overwrite a file another program changed', async () => {
    const path = newDbFile('conflict.db');
    const a = new SqliteAdapter({ filePath: path, wasmPath });
    await a.connect();
    await a.query('CREATE TABLE t (a TEXT)', [], { maxRows: 10 });

    const b = new SqliteAdapter({ filePath: path, wasmPath });
    await b.connect();
    await new Promise((r) => setTimeout(r, 20));
    await b.query('INSERT INTO t VALUES (?)', ['from b'], { maxRows: 10 });

    await expect(a.query('INSERT INTO t VALUES (?)', ['from a'], { maxRows: 10 })).rejects.toThrow(
      /changed by another program/,
    );
    // After the failed save, memory matches the file again instead of showing the unsaved row.
    const after = await a.query('SELECT a FROM t', [], { maxRows: 10 });
    expect(after.rows).toEqual([['from b']]);
    await a.close();
    await b.close();
  });
});

describe('SQLite safety', () => {
  it('refuses missing paths and files that are not databases', async () => {
    await expect(new SqliteAdapter({ filePath: join(dir, 'typo.db'), wasmPath }).connect()).rejects.toThrow(/not found/);
    const text = join(dir, 'notes.txt');
    writeFileSync(text, 'hello, this is not a database at all, just some text padding it out to a page');
    await expect(new SqliteAdapter({ filePath: text, wasmPath }).connect()).rejects.toThrow(/not a SQLite database/);
  });

  it('saves writes hidden behind WITH and DDL', async () => {
    const path = newDbFile('with.db');
    const a = new SqliteAdapter({ filePath: path, wasmPath });
    await a.connect();
    await a.query('CREATE TABLE t (a INTEGER)', [], { maxRows: 10 });
    await a.query('INSERT INTO t VALUES (1), (2)', [], { maxRows: 10 });
    await a.query('WITH x AS (SELECT 1 AS v) DELETE FROM t WHERE a IN (SELECT v FROM x)', [], { maxRows: 10 });
    await a.close();

    const b = new SqliteAdapter({ filePath: path, wasmPath });
    await b.connect();
    expect((await b.query('SELECT a FROM t', [], { maxRows: 10 })).rows).toEqual([[2]]);
    await b.close();
  });
});
