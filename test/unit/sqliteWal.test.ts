import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import { describeOpenError } from '../../src/features/sqliteFiles/errors';

const dir = mkdtempSync(join(tmpdir(), 'data-studio-wal-'));
const wasmPath = resolve('node_modules/sql.js/dist/sql-wasm.wasm');
const opts = { maxRows: 100 };

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function hasSqliteCli(): boolean {
  try {
    execFileSync('sqlite3', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** A database with table t holding 'one'; with `wal`, its header is switched to WAL mode (bytes 18 and 19 = 2). */
async function makeDb(name: string, wal: boolean): Promise<string> {
  const path = join(dir, name);
  writeFileSync(path, '');
  const adapter = new SqliteAdapter({ filePath: path, wasmPath });
  await adapter.connect();
  await adapter.query('CREATE TABLE t (a TEXT)', [], opts);
  await adapter.query("INSERT INTO t VALUES ('one')", [], opts);
  await adapter.close();
  if (wal) {
    const bytes = readFileSync(path);
    bytes[18] = 2;
    bytes[19] = 2;
    writeFileSync(path, bytes);
  }
  return path;
}

/** Stands in for a log another program has not checkpointed yet; only its size matters to the checks. */
const pendingWal = Buffer.alloc(4096, 1);

describe('SQLite databases in WAL mode', () => {
  it('refuses to open a database whose -wal file holds changes', async () => {
    const path = await makeDb('pending.db', true);
    writeFileSync(`${path}-wal`, pendingWal);
    const adapter = new SqliteAdapter({ filePath: path, wasmPath });
    await expect(adapter.connect()).rejects.toThrow(/write-ahead log.*wal_checkpoint\(TRUNCATE\)/s);
    expect(adapter.isAlive()).toBe(false);
  });

  it('refuses read-only opening too, since the data would be out of date', async () => {
    const path = await makeDb('pending-ro.db', false);
    writeFileSync(`${path}-wal`, pendingWal);
    await expect(new SqliteAdapter({ filePath: path, wasmPath, readOnly: true }).connect()).rejects.toThrow(/write-ahead log/);
  });

  it('opens and reads a WAL-mode database with an empty or missing -wal file', async () => {
    const path = await makeDb('clean.db', true);
    const missing = new SqliteAdapter({ filePath: path, wasmPath });
    await missing.connect();
    expect((await missing.query('SELECT a FROM t', [], opts)).rows).toEqual([['one']]);
    await missing.close();

    writeFileSync(`${path}-wal`, '');
    writeFileSync(`${path}-shm`, Buffer.alloc(32768));
    const empty = new SqliteAdapter({ filePath: path, wasmPath });
    await empty.connect();
    expect((await empty.query('SELECT a FROM t', [], opts)).rows).toEqual([['one']]);
    await empty.close();
  });

  it('saves to a WAL-mode database with an empty -wal file, leaving it in rollback mode', async () => {
    const path = await makeDb('save.db', true);
    writeFileSync(`${path}-wal`, '');
    const adapter = new SqliteAdapter({ filePath: path, wasmPath });
    await adapter.connect();
    await adapter.query("INSERT INTO t VALUES ('two')", [], opts);
    await adapter.close();
    const header = readFileSync(path).subarray(18, 20);
    expect([...header]).toEqual([1, 1]);

    const again = new SqliteAdapter({ filePath: path, wasmPath });
    await again.connect();
    expect((await again.query('SELECT a FROM t ORDER BY a', [], opts)).rows).toEqual([['one'], ['two']]);
    await again.close();
  });

  it('refuses to save once another program has written to the -wal file, and leaves the file alone', async () => {
    const path = await makeDb('late-wal.db', true);
    const adapter = new SqliteAdapter({ filePath: path, wasmPath });
    await adapter.connect();
    const before = readFileSync(path);
    const mtime = statSync(path).mtimeMs;
    writeFileSync(`${path}-wal`, pendingWal);

    await expect(adapter.query("INSERT INTO t VALUES ('lost?')", [], opts)).rejects.toThrow(/-wal is not empty.*not saved/s);
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(statSync(path).mtimeMs).toBe(mtime);
    // The unsaved change cannot be shown: the file cannot be reloaded, so the connection is closed.
    expect(adapter.isAlive()).toBe(false);
  });

  it.skipIf(!hasSqliteCli())('keeps the data when SQLite reads a saved file next to an empty -wal and a leftover -shm', async () => {
    const path = join(dir, 'real.db');
    execFileSync('sqlite3', [path, "PRAGMA journal_mode=WAL; CREATE TABLE t (a TEXT); INSERT INTO t VALUES ('one');"]);
    execFileSync('sqlite3', [path, 'PRAGMA wal_checkpoint(TRUNCATE);']);
    // Some builds delete the -wal on close; make sure an empty one is there, as a running program would leave it.
    writeFileSync(`${path}-wal`, '');

    const adapter = new SqliteAdapter({ filePath: path, wasmPath });
    await adapter.connect();
    await adapter.query("INSERT INTO t VALUES ('two')", [], opts);
    await adapter.close();

    const out = execFileSync('sqlite3', [path, "SELECT group_concat(a, ',') FROM (SELECT a FROM t ORDER BY a); PRAGMA integrity_check;"]);
    expect(out.toString().trim().split('\n')).toEqual(['one,two', 'ok']);
  });
});

describe('describeOpenError for pending WAL changes', () => {
  it('tells the user to close the other program or checkpoint', () => {
    const failure = describeOpenError(new Error('/x.db has changes that are still only in its write-ahead log (/x.db-wal)'));
    expect(failure.message).toMatch(/-wal file.*checkpoint/);
  });
});
