import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { viewNameFor } from '../../src/adapters/duckdb/dataFile';
import { describeDuckDbFileError } from '../../src/features/duckdbFiles/errors';
import { readPreview, readSchema, readStats, readSummary, type SchemaColumn } from '../../src/features/duckdbFiles/parquetMetadata';
import { probeFile } from '../../src/features/duckdbFiles/probe';
import { listObjects } from '../../src/features/openedFiles/objects';
import type { ParquetPreview, ParquetStats, ParquetSummary } from '../../src/shared/fileOverviewProtocol';
import { duckDbSandbox, newDatabase, openAdapter, run } from '../helpers/duckdbFiles';
import { removeFolder } from '../helpers/files';

const dir = duckDbSandbox();
let maker: DuckDbAdapter;

beforeAll(async () => {
  maker = await newDatabase(dir, 'maker.duckdb');
});
afterAll(async () => {
  await maker.close();
  removeFolder(dir);
});

async function write(name: string, select: string, options = ''): Promise<string> {
  const path = join(dir, name);
  await run(maker, `COPY (${select}) TO '${path.replaceAll("'", "''")}' (FORMAT parquet${options})`);
  return path;
}

interface Page {
  readonly summary: ParquetSummary;
  readonly schema: readonly SchemaColumn[];
  readonly stats: ParquetStats;
  readonly preview: ParquetPreview;
}

/** Reads everything the page shows, as the editor does. */
async function page(path: string): Promise<Page> {
  expect((await probeFile(path)).check).toEqual({ kind: 'parquet' });
  const adapter = await openAdapter(path);
  try {
    const schema = await readSchema(adapter, path);
    return {
      summary: await readSummary(adapter, path),
      schema,
      stats: await readStats(adapter, path, schema),
      preview: await readPreview(adapter, viewNameFor(path), schema),
    };
  } finally {
    await adapter.close();
  }
}

describe('the Parquet page', () => {
  it.each([
    ['uncompressed', 'UNCOMPRESSED'], ['snappy', 'SNAPPY'], ['gzip', 'GZIP'], ['zstd', 'ZSTD'], ['brotli', 'BROTLI'], ['lz4', 'LZ4'], ['lz4_raw', 'LZ4_RAW'],
  ])('names the codec %s', async (codec, shown) => {
    const path = await write(`codec_${codec}.parquet`, "SELECT range AS id, 'name ' || range AS name FROM range(5000)", `, COMPRESSION ${codec}`);
    const { summary, stats, preview } = await page(path);
    expect(summary).toEqual({ rows: 5000, rowGroups: 1, createdBy: expect.stringContaining('DuckDB') });
    expect(stats.codecs).toHaveLength(1);
    expect(stats.codecs[0]).toContain(shown.split('_')[0]);
    expect(stats.columns.every((c) => c.compressedBytes > 0 && c.nullCount === 0)).toBe(true);
    expect([preview.rows.length, preview.rows[1]]).toEqual([20, [1, 'name 1']]);
  });

  it('shows nested columns as one column each', async () => {
    const path = await write(
      'nested.parquet',
      "SELECT range AS id, [range, 2] AS l, {'a': 1, 'b': ['x']} AS s, MAP {'k': 2} AS m, [{'x': 1, 'y': 'z'}] AS ls, CASE WHEN range < 4 THEN 'v' END AS \"odd, name.x\" FROM range(10)",
    );
    const { schema, stats, preview } = await page(path);
    expect(schema.map((c) => [c.name, c.type])).toEqual([
      ['id', 'BIGINT'], ['l', 'BIGINT[]'], ['s', 'STRUCT(a INTEGER, b VARCHAR[])'], ['m', 'MAP(VARCHAR, INTEGER)'],
      ['ls', 'STRUCT(x INTEGER, y VARCHAR)[]'], ['odd, name.x', 'VARCHAR'],
    ]);
    expect(stats.columns.map((c) => c.nullCount)).toEqual([0, null, null, null, null, 6]);
    expect(stats.columns.every((c) => c.compressedBytes > 0)).toBe(true);
    expect(preview.rows[0]).toEqual([0, '[0,2]', '{"a":1,"b":["x"]}', '{"k":2}', '[{"x":1,"y":"z"}]', 'v']);
  });

  it('shows a file without rows or row groups', async () => {
    const { summary, schema, stats, preview } = await page(await write('none.parquet', "SELECT 1 AS id, 'x' AS name WHERE false"));
    expect(summary).toMatchObject({ rows: 0, rowGroups: 0 });
    expect(schema.map((c) => c.name)).toEqual(['id', 'name']);
    expect(stats).toEqual({ codecs: [], columns: [{ compressedBytes: 0, nullCount: null }, { compressedBytes: 0, nullCount: null }] });
    expect(preview).toEqual({ columns: ['id', 'name'], rows: [], totalColumns: 2 });
  });

  it('handles hundreds of columns in many row groups', async () => {
    const list = Array.from({ length: 600 }, (_, i) => `range + ${i} AS c${i}`).join(', ');
    const path = await write('wide.parquet', `SELECT ${list} FROM range(20480)`, ', ROW_GROUP_SIZE 2048');
    const { summary, schema, stats, preview } = await page(path);
    expect([summary.rowGroups, schema.length, stats.columns.length]).toEqual([10, 600, 600]);
    expect([preview.columns.length, preview.totalColumns, preview.rows.length]).toEqual([100, 600, 20]);
  });

  it('opens files with odd names, and shows the new contents after a change', async () => {
    const path = await write("it's 100% [odd] é.parquet", 'SELECT 1 AS a');
    expect((await page(path)).preview.rows).toEqual([[1]]);
    const adapter = await openAdapter(path);
    try {
      await write("it's 100% [odd] é.parquet", "SELECT 'x' AS b, 2 AS c");
      const schema = await readSchema(adapter, path);
      expect(schema.map((c) => c.name)).toEqual(['b', 'c']);
      const view = viewNameFor(path);
      expect((await readPreview(adapter, view, schema)).rows).toEqual([['x', 2]]);
      expect((await adapter.listColumns({ schema: 'main', name: view })).map((c) => c.name)).toEqual(['b', 'c']);
    } finally {
      await adapter.close();
    }
  });

  it('works on a read-only connection', async () => {
    const path = await write('locked.parquet', 'SELECT 1 AS a');
    const adapter = await openAdapter(path, true);
    const schema = await readSchema(adapter, path);
    expect([(await readSummary(adapter, path)).rows, (await readStats(adapter, path, schema)).codecs.length, (await readPreview(adapter, 'locked', schema)).rows]).toEqual([1, 1, [[1]]]);
    await adapter.close();
  });
});

describe('files that are not what their name says', () => {
  const problemOf = async (name: string, content: Uint8Array | string): Promise<unknown> => {
    writeFileSync(join(dir, name), content);
    const { check } = await probeFile(join(dir, name));
    return check.kind === 'problem' ? check.problem : check.kind;
  };

  it('are recognised without DuckDB', async () => {
    const good = readFileSync(await write('good.parquet', 'SELECT range AS a FROM range(5000)'));
    expect(await problemOf('empty.parquet', '')).toBe('empty');
    expect(await problemOf('text.parquet', 'id,name\n1,Ann\n')).toBe('notParquet');
    expect(await problemOf('cut.parquet', good.subarray(0, good.length - 50))).toBe('cutOff');
    expect(await problemOf('text.duckdb', 'just some text, not a database')).toBe('notDuckDb');
    expect(await problemOf('lite.duckdb', `SQLite format 3\0${'x'.repeat(200)}`)).toBe('sqlite');
    expect((await probeFile(join(dir, 'maker.duckdb'))).check).toEqual({ kind: 'database' });
    await expect(probeFile(join(dir, 'missing.parquet'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(probeFile(dir)).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('say that they are damaged when only DuckDB can tell', async () => {
    const good = readFileSync(await write('good2.parquet', 'SELECT range AS a FROM range(5000)'));
    const broken = Buffer.from(good);
    broken.fill(0x41, good.length - 200, good.length - 8);
    expect(await problemOf('broken.parquet', broken)).toBe('parquet');
    const error = await openAdapter(join(dir, 'broken.parquet')).catch((e: unknown) => e);
    expect(describeDuckDbFileError(error).message).toBe('The file looks damaged, so it could not be opened.');
  });

  it('say that they are encrypted', async () => {
    // Writing encrypted files needs an extension otherwise; these are only for this test.
    await run(maker, "SET force_mbedtls_unsafe = 'true'");
    await run(maker, "PRAGMA add_parquet_key('k', '0123456789112345')");
    const path = await write('secret.parquet', 'SELECT 1 AS a', ", ENCRYPTION_CONFIG {footer_key: 'k'}");
    const { check } = await probeFile(path);
    if (check.kind === 'problem') {
      expect(check.problem).toBe('encrypted');
    } else {
      const error = await openAdapter(path).catch((e: unknown) => e);
      expect(describeDuckDbFileError(error).message).toMatch(/Parquet file is encrypted/);
    }
    await run(maker, `ATTACH '${join(dir, 'secret.duckdb')}' AS secret (ENCRYPTION_KEY 'abc')`);
    await run(maker, 'CREATE TABLE secret.t AS SELECT 1 AS a');
    await run(maker, 'DETACH secret');
    const error = await openAdapter(join(dir, 'secret.duckdb')).catch((e: unknown) => e);
    expect(describeDuckDbFileError(error).message).toMatch(/DuckDB database is encrypted/);
  });
});

describe('the DuckDB database page', () => {
  it('lists tables and views of every schema', async () => {
    const adapter = await newDatabase(dir, 'shop.duckdb', ['CREATE TABLE a (x INT)', 'CREATE VIEW b AS SELECT * FROM a', 'CREATE SCHEMA other', 'CREATE TABLE other.a (y INT)']);
    const objects = await listObjects(adapter, await adapter.listSchemas());
    expect(objects.map((o) => [o.schema, o.name, o.kind])).toEqual([['main', 'a', 'table'], ['main', 'b', 'view'], ['other', 'a', 'table']]);
    expect(new Set(objects.map((o) => o.id)).size).toBe(3);
    await adapter.close();
  });
});
