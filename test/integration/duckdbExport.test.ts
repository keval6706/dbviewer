import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { QueryCancelledError } from '../../src/adapters/queryControl';
import { SerializedAdapter } from '../../src/adapters/serialized';
import { writeQueryToParquet } from '../../src/features/runToFile/writeParquet';
import type { CellValue } from '../../src/shared/types';
import { duckDbSandbox, newDatabase, openAdapter, rows, run } from '../helpers/duckdbFiles';
import { removeFolder } from '../helpers/files';

const dir = duckDbSandbox();
afterAll(() => removeFolder(dir));

const write = (adapter: DuckDbAdapter, sql: string, filePath: string, params: readonly CellValue[] = [], signal = new AbortController().signal) =>
  writeQueryToParquet(new SerializedAdapter(adapter), { sql, params, filePath, signal });

async function read(path: string, sql: string): Promise<unknown> {
  const adapter = await openAdapter(path);
  try {
    return await rows(adapter, sql);
  } finally {
    await adapter.close();
  }
}

/** Names left beside an export: a temporary file must never stay. */
const filesIn = (folder: string): string[] => readdirSync(folder).sort();

describe('writing a query to Parquet', () => {
  it('writes every row with zstd, with types, parameters and comments', async () => {
    const db = await newDatabase(dir, 'a.duckdb', ["CREATE TABLE t AS SELECT range AS id, 'n' || range AS name, [range] AS l FROM range(300000)"]);
    const out = join(dir, "it's out.parquet");
    const outcome = await write(db, 'select * from t where id >= $1 and name <> $2 order by id desc; -- all of them', out, [10, 'n11']);
    expect(outcome).toMatchObject({ rows: 299_989, result: { affectedRows: 299_989, columns: [] } });
    expect(await read(out, 'SELECT count(*), max(id), any_value(typeof(l)) FROM it_s_out')).toEqual([[299_989, 299_999, 'BIGINT[]']]);
    expect(await rows(db, `SELECT DISTINCT compression FROM parquet_metadata('${out.replaceAll("'", "''")}')`)).toEqual([['ZSTD']]);

    await write(db, 'select 1 as a -- no line break', out);
    expect(await read(out, 'FROM it_s_out')).toEqual([[1]]);
    for (const sql of ['FROM t LIMIT 3', 'WITH x AS (SELECT 1 AS a) SELECT * FROM x', 'PIVOT (FROM t LIMIT 5) ON name USING count(*)', 'SUMMARIZE t', 'DESCRIBE t']) {
      expect((await write(db, sql, out)).rows, sql).toBeGreaterThan(0);
    }
    await db.close();
  });

  it('works on read-only connections and sees an open transaction, and the guard stays', async () => {
    const db = await newDatabase(dir, 'b.duckdb', ['CREATE TABLE t AS SELECT 1 AS a']);
    await run(db, 'BEGIN');
    await run(db, 'INSERT INTO t VALUES (2)');
    const out = join(dir, 'b out.parquet');
    expect((await write(db, 'FROM t', out)).rows).toBe(2);
    await run(db, 'ROLLBACK');
    await db.close();
    const readOnly = await openAdapter(join(dir, 'b.duckdb'), true);
    expect((await write(readOnly, 'FROM t', out)).rows).toBe(1);
    await expect(run(readOnly, `COPY t TO '${join(dir, 'leak.parquet')}'`)).rejects.toThrow(/read-only/);
    await readOnly.close();
  });

  it('refuses anything but one reading query, and writes nothing', async () => {
    const folder = join(dir, 'refused');
    mkdirSync(folder);
    const out = join(folder, 'x.parquet');
    const leak = join(folder, 'leak');
    const db = await newDatabase(dir, 'c.duckdb', ['CREATE TABLE t AS SELECT 1 AS a', 'CREATE SEQUENCE s']);
    for (const sql of [
      'INSERT INTO t VALUES (2)', 'DELETE FROM t', `COPY t TO '${leak}'`, `EXPORT DATABASE '${leak}'`, `select 1) TO '${leak}'; --`, `select 1) TO '${leak}' (FORMAT csv); copy (select 2`,
      'select 1; select 2', `select 1; COPY t TO '${leak}'`, 'WITH x AS (INSERT INTO t VALUES (3) RETURNING a) FROM x', "select nextval('s')", 'EXPLAIN SELECT 1', 'PRAGMA table_info(t)',
      "SET TimeZone = 'UTC'", 'BEGIN', '', '-- nothing', 'select * from missing_table', 'select 1 /* open',
    ]) {
      await expect(write(db, sql, out), sql).rejects.toThrow();
    }
    expect(filesIn(folder)).toEqual([]);
    expect(await rows(db, 'FROM t')).toEqual([[1]]);
    const error = await write(db, 'select 1,\n  nope from t', out).catch((e: unknown) => e);
    expect(error).toMatchObject({ position: 13 });
    await db.close();
  });

  it('can be cancelled, keeping the old file and leaving nothing behind', async () => {
    const folder = join(dir, 'cancel');
    mkdirSync(folder);
    const out = join(folder, 'x.parquet');
    writeFileSync(out, 'old');
    const db = await newDatabase(dir, 'd.duckdb');
    const controller = new AbortController();
    const started = performance.now();
    setTimeout(() => controller.abort(), 300);
    await expect(write(db, 'SELECT range AS a, random() AS r, hash(range) AS h FROM range(20000000000)', out, [], controller.signal)).rejects.toBeInstanceOf(QueryCancelledError);
    expect(performance.now() - started).toBeLessThan(10_000);
    expect([filesIn(folder), readFileSync(out, 'utf8')]).toEqual([['x.parquet'], 'old']);
    expect(await rows(db, 'SELECT 1')).toEqual([[1]]);
    await db.close();
  });
});

describe('an export over a file the query reads', () => {
  it('is recognised however the file is named', async () => {
    const maker = await newDatabase(dir, 'e.duckdb');
    const folder = join(dir, 'lake');
    mkdirSync(join(folder, 'year=2026'), { recursive: true });
    const copy = async (name: string): Promise<string> => {
      const path = join(folder, name);
      await run(maker, `COPY (SELECT 1 AS a) TO '${path}' (FORMAT parquet)`);
      return path;
    };
    const opened = await copy('opened.parquet');
    const other = await copy('other.parquet');
    const part = await copy('year=2026/part.parquet');
    const unused = await copy('unused.parquet');
    const adapter = await openAdapter(opened);
    const reads = (sql: string, target: string, params: readonly CellValue[] = []) => adapter.readsFile(sql, params, target);

    expect(await reads('FROM opened', opened)).toBe(true);
    expect(await reads('FROM opened', join(dirname(opened), '..', 'lake', 'opened.parquet'))).toBe(true);
    expect(await reads("-- it's joined\nFROM opened JOIN 'other.parquet' USING (a)", other)).toBe(true);
    expect(await reads(`FROM "${other}"`, other)).toBe(true);
    expect(await reads("FROM read_parquet(['other.parquet'])", other)).toBe(true);
    expect(await reads('FROM read_parquet($1)', other, [other])).toBe(true);
    expect(await reads(`FROM '${folder}/*/*.parquet'`, part)).toBe(true);
    expect(await reads("FROM 'year=*/*.parquet'", part)).toBe(true);
    await run(adapter, "CREATE VIEW hidden AS FROM 'other.parquet'");
    expect(await reads('FROM hidden', other)).toBe(true);

    expect(await reads('FROM opened', unused)).toBe(false);
    expect(await reads('FROM opened', join(folder, 'new.parquet'))).toBe(false);
    await adapter.close();
    await maker.close();
  });
});
