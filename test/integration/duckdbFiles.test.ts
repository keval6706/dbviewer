import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { openInstanceCount } from '../../src/adapters/duckdb/instances';
import { errorDetailOf } from '../../src/query/errorDetail';
import { buildFilterWhere } from '../../src/sql/filters';
import { splitStatements } from '../../src/sql/splitStatements';
import { buildCount, buildSelectPage } from '../../src/sql/dialect';
import { isWindows, removeFolder, trySymlink } from '../helpers/files';
import { duckDbSandbox, newDatabase, openAdapter, rows, run } from '../helpers/duckdbFiles';

const dir = duckDbSandbox();
const homeHadDuckDb = existsSync(join(homedir(), '.duckdb'));
let maker: DuckDbAdapter;

beforeAll(async () => {
  maker = await newDatabase(dir, 'maker.duckdb');
});
afterAll(async () => {
  await maker.close();
  removeFolder(dir);
});

/** Writes a query's result to a file in the sandbox and returns its path. */
async function write(name: string, select: string, options = 'FORMAT parquet'): Promise<string> {
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  await run(maker, `COPY (${select}) TO '${path.replaceAll("'", "''")}' (${options})`);
  return path;
}

async function withFile<T>(path: string, use: (adapter: DuckDbAdapter) => Promise<T>, readOnly = false): Promise<T> {
  const adapter = await openAdapter(path, readOnly);
  try {
    return await use(adapter);
  } finally {
    await adapter.close();
  }
}

/** A file name that is also a pattern. */
const PATTERN_NAME = isWindows ? 'part[1].parquet' : 'part[1]*.parquet';

describe('data files', () => {
  it.each(['uncompressed', 'snappy', 'gzip', 'zstd', 'lz4', 'lz4_raw', 'brotli'])('reads Parquet compressed with %s', async (codec) => {
    const path = await write(`codec_${codec}.parquet`, "SELECT range AS id, 'name ' || range AS name FROM range(5000)", `FORMAT parquet, COMPRESSION ${codec}`);
    const before = readFileSync(path);
    await withFile(path, async (a) => {
      expect(await a.listTables('main')).toEqual([{ schema: 'main', name: `codec_${codec}`, kind: 'view' }]);
      expect(await rows(a, `SELECT count(*), max(name) FROM codec_${codec}`)).toEqual([[5000, 'name 999']]);
    });
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it('keeps nested, decimal and date types', async () => {
    const path = await write('types.parquet', "SELECT 12.34::DECIMAL(18,2) AS d, DATE '2026-01-02' AS day, TIMESTAMP '2026-01-02 03:04:05' AS at_time, [1, 2] AS l, {'a': 1, 'b': ['x']} AS s, MAP {'k': 2} AS m");
    await withFile(path, async (a) => {
      expect(await rows(a, 'SELECT * FROM types')).toEqual([['12.34', '2026-01-02', '2026-01-02 03:04:05', '[1,2]', '{"a":1,"b":["x"]}', '{"k":2}']]);
      const columns = await a.listColumns({ schema: 'main', name: 'types' });
      expect(columns.map((c) => c.dataType)).toEqual(['DECIMAL(18,2)', 'DATE', 'TIMESTAMP', 'INTEGER[]', 'STRUCT(a INTEGER, b VARCHAR[])', 'MAP(VARCHAR, INTEGER)']);
      expect(columns.some((c) => c.isPrimaryKey)).toBe(false);
    });
  });

  it('browses a file of over a million rows a page at a time, with filters, sorting and search', async () => {
    const path = await write('big.parquet', "SELECT range AS id, 'customer ' || range AS name FROM range(1500000)");
    const table = { schema: 'main', name: 'big' };
    await withFile(path, async (a) => {
      const page = await run(a, buildSelectPage('duckdb', table, { limit: 200, offset: 1_000_000, orderBy: { column: 'id', descending: false } }));
      expect([page.rows.length, page.rows[0][0]]).toEqual([200, 1_000_000]);
      const limited = await run(a, 'SELECT * FROM big', [], 100);
      expect(limited).toMatchObject({ truncated: true });
      expect(limited.rows).toHaveLength(100);
      const columns = await a.listColumns(table);
      const where = buildFilterWhere('duckdb', columns, {
        filters: [{ column: 'id', op: 'gte', value: '1499990' }, { column: 'name', op: 'endsWith', value: '95' }],
        search: 'CUSTOMER 1499',
        where: 'id % 5 = 0',
      });
      expect(await rows(a, buildCount('duckdb', table, where.text), where.params)).toEqual([[1]]);
    });
  });

  it('reads CSV, TSV, JSON and newline-delimited JSON', async () => {
    const files: readonly (readonly [string, string])[] = [
      ['c.csv', 'id,name\n1,"a,b"\n'],
      ['t.tsv', 'id\tname\n1\ta,b\n'],
      ['j.json', '[{"id":1,"name":"a,b"}]'],
      ['l.jsonl', '{"id":1,"name":"a,b"}\n'],
      ['n.ndjson', '{"id":1,"name":"a,b"}\n'],
    ];
    for (const [name, content] of files) {
      writeFileSync(join(dir, name), content);
      const result = await withFile(join(dir, name), (a) => run(a, `SELECT * FROM ${name[0]}`));
      expect(result, name).toMatchObject({ columns: ['id', 'name'], rows: [[1, 'a,b']] });
    }
  });

  it('opens files with quotes, spaces, wildcards and other scripts in their names, and only that file', async () => {
    mkdirSync(join(dir, "it's a folder"));
    for (const name of ["it's a folder/O'Brien sales.parquet", '2024 données été.parquet', '売上.parquet', PATTERN_NAME, 'select.parquet']) {
      await write(name, `SELECT '${name.replaceAll("'", "''")}' AS file`);
    }
    // Would also match PATTERN_NAME read as a pattern.
    await write(isWindows ? 'part1.parquet' : 'part1x.parquet', "SELECT 'wrong' AS file");
    const open = async (name: string) =>
      withFile(join(dir, name), async (a) => {
        const [{ name: view, schema }] = await a.listTables('main');
        return [view, (await rows(a, buildSelectPage('duckdb', { schema, name: view }, { limit: 10, offset: 0 })))];
      });
    expect(await open("it's a folder/O'Brien sales.parquet")).toEqual(['O_Brien_sales', [["it's a folder/O'Brien sales.parquet"]]]);
    expect(await open('2024 données été.parquet')).toEqual(['_2024_données_été', [['2024 données été.parquet']]]);
    expect(await open('売上.parquet')).toEqual(['売上', [['売上.parquet']]]);
    expect(await open(PATTERN_NAME)).toEqual(['part_1', [[PATTERN_NAME]]]);
    expect(await open('select.parquet')).toEqual(['select', [['select.parquet']]]);
  });

  it('joins files in the same folder by name', async () => {
    const path = await write('orders.parquet', 'SELECT 1 AS id, 7 AS customer_id');
    writeFileSync(join(dir, 'customers.csv'), 'id,name\n7,Ann\n');
    await withFile(path, async (a) => {
      expect(await rows(a, "SELECT o.id, c.name FROM orders o JOIN 'customers.csv' c ON c.id = o.customer_id")).toEqual([[1, 'Ann']]);
    });
  });

  it('runs the examples in the README', async () => {
    const path = await write('lake/orders.parquet', 'SELECT * FROM (VALUES (1, 1, 10), (2, 1, 5), (3, 2, 7)) t(id, customer_id, amount)');
    await write('lake/customers.parquet', "SELECT * FROM (VALUES (1, 'Ann', 'IN'), (2, 'Bo', 'NO')) t(id, name, country)");
    await write('lake/2026/a.parquet', 'SELECT 1 AS n');
    await write('lake/2026/b.parquet', 'SELECT 2 AS n');
    writeFileSync(join(dir, 'lake/regions.csv'), 'country,region\nIN,Asia\nNO,Europe\n');
    const readme = readFileSync(join(__dirname, '../../README.md'), 'utf8').replaceAll('\r\n', '\n');
    const examples = splitStatements(/With `orders\.parquet` open.*?```sql\n(.*?)```/s.exec(readme)?.[1] ?? '');
    const results = await withFile(path, async (a) => {
      const found = [];
      for (const { text } of examples) found.push(await rows(a, text));
      return found;
    });
    expect(results.map((r) => [...r].sort())).toEqual([[['Ann', 15], ['Bo', 7]], [['Asia', 2], ['Europe', 1]], [[2]]]);
  });

  it('explains missing and damaged files', async () => {
    await expect(openAdapter(join(dir, 'missing.parquet'))).rejects.toThrow(/File not found: .*missing\.parquet/);
    await expect(openAdapter(join(dir, 'missing.duckdb'))).rejects.toThrow(/File not found/);
    writeFileSync(join(dir, 'damaged.parquet'), 'not parquet at all, only text that is long enough');
    await expect(openAdapter(join(dir, 'damaged.parquet'))).rejects.toThrow(/Could not open .*damaged\.parquet/);
    writeFileSync(join(dir, 'damaged.duckdb'), 'x'.repeat(10_000));
    await expect(openAdapter(join(dir, 'damaged.duckdb'))).rejects.toThrow(/not a DuckDB database, or it is damaged/);
    writeFileSync(join(dir, 'lite.db'), `SQLite format 3\0${'x'.repeat(200)}`);
    await expect(openAdapter(join(dir, 'lite.db'))).rejects.toThrow(/is a SQLite database/);
    expect(openInstanceCount()).toBe(1);
  });
});

describe('sharing a file', () => {
  it('uses one instance for every adapter, also through links, and closes it with the last', async () => {
    const first = await newDatabase(dir, 'shared.duckdb', ['CREATE TABLE t (a INT PRIMARY KEY)']);
    const path = join(dir, 'shared.duckdb');
    const link = trySymlink(path, join(dir, 'symlink.duckdb')) ? join(dir, 'symlink.duckdb') : path;
    linkSync(path, join(dir, 'hardlink.duckdb'));
    const before = openInstanceCount();
    const others = await Promise.all([openAdapter(path), openAdapter(link), openAdapter(join(dir, 'hardlink.duckdb'))]);
    expect(openInstanceCount()).toBe(before);
    await Promise.all([first, ...others].map((a, i) => run(a, `INSERT INTO t VALUES (${i})`)));
    expect(await rows(first, 'SELECT count(*) FROM t')).toEqual([[4]]);
    await first.close();
    expect(await rows(others[0], 'SELECT count(*) FROM t')).toEqual([[4]]);
    await Promise.all(others.map((a) => a.close()));
    expect(openInstanceCount()).toBe(before - 1);
    expect(await withFile(path, (a) => rows(a, 'SELECT count(*) FROM t'))).toEqual([[4]]);
  });

  it('does not open one file both read-only and for writing', async () => {
    const writer = await newDatabase(dir, 'modes.duckdb');
    await expect(openAdapter(join(dir, 'modes.duckdb'), true)).rejects.toThrow(/already open for writing.*Disconnect/);
    expect(await rows(writer, 'SELECT 1')).toEqual([[1]]);
    await writer.close();
    await withFile(join(dir, 'modes.duckdb'), (a) => rows(a, 'SELECT 1'), true);
  });

  it('does not let ATTACH open a file a second time, in either order', async () => {
    const a = await newDatabase(dir, 'attach_a.duckdb');
    const b = await newDatabase(dir, 'attach_b.duckdb', ['CREATE TABLE t (x INT)']);
    const path = join(dir, 'attach_b.duckdb');
    await expect(run(a, `SELECT 1; ATTACH IF NOT EXISTS '${path}' AS b`)).rejects.toThrow(/already open in this window/);
    await b.close();
    await run(a, `ATTACH '${path}' AS b`);
    await run(a, 'INSERT INTO b.t VALUES (1)');
    await expect(openAdapter(path)).rejects.toThrow(/attached.*DETACH/);
    await run(a, 'DETACH b');
    expect(await withFile(path, (x) => rows(x, 'SELECT x FROM t'))).toEqual([[1]]);
    await run(a, "ATTACH ':memory:' AS m");
    await a.close();
  });

  describe('with another process', () => {
    let holder: ChildProcess | undefined;
    afterAll(async () => {
      if (!holder) return;
      const gone = once(holder, 'exit');
      holder.kill();
      await gone;
    });

    it('says that the file is locked', async () => {
      await (await newDatabase(dir, 'locked.duckdb')).close();
      const path = join(dir, 'locked.duckdb');
      const api = createRequire(__filename).resolve('@duckdb/node-api');
      const script = `require(${JSON.stringify(api)}).DuckDBInstance.create(${JSON.stringify(path)}).then((i) => { globalThis.i = i; console.log('open'); setInterval(() => {}, 1000); })`;
      holder = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
      await once(holder.stdout!, 'data');
      await expect(openAdapter(path)).rejects.toThrow(/locked: another program or VS Code window has it open/);
    });
  });
});

describe('read-only connections', () => {
  it('refuse everything that writes, inside the file or outside it', async () => {
    const db = await newDatabase(dir, 'ro.duckdb', ['CREATE TABLE t (a INT)', 'INSERT INTO t VALUES (1)', 'CREATE SEQUENCE sq']);
    await db.close();
    const out = join(dir, 'leak.csv');
    await withFile(
      join(dir, 'ro.duckdb'),
      async (a) => {
        const refused = [
          'INSERT INTO t VALUES (2)', 'CREATE TEMP TABLE x (a INT)', `COPY t TO '${out}'`, `EXPLAIN ANALYZE COPY t TO '${out}'`, `ATTACH '${join(dir, 'new.duckdb')}' AS n`,
          'INSTALL httpfs', 'LOAD httpfs', `EXPORT DATABASE '${join(dir, 'export')}'`, 'CHECKPOINT', 'CALL pragma_version()', "SET memory_limit = '1GB'", 'PRAGMA enable_profiling',
          `PREPARE p AS COPY t TO '${out}'`, "SELECT nextval('sq')", `SELECT 1; COPY t TO '${out}'`, "WITH x AS (INSERT INTO t VALUES (3) RETURNING a) SELECT * FROM x",
        ];
        for (const sql of refused) await expect(run(a, sql), sql).rejects.toThrow(/read-only/);
        for (const sql of ['SELECT * FROM t', 'FROM t', 'EXPLAIN SELECT 1', 'DESCRIBE t', 'SHOW TABLES', 'PRAGMA table_info(t)', 'SUMMARIZE t', 'PIVOT t ON a USING count(*)', "SET TimeZone = 'UTC'"]) {
          await expect(run(a, sql), sql).resolves.toBeDefined();
        }
        expect(await rows(a, 'SELECT count(*) FROM t')).toEqual([[1]]);
      },
      true,
    );
    expect(existsSync(out)).toBe(false);
    expect(existsSync(join(dir, 'new.duckdb'))).toBe(false);
  });

  it('refuse the same on a data file, which has no read-only mode of its own', async () => {
    const path = await write('ro.parquet', 'SELECT 1 AS a');
    const before = readFileSync(path);
    await withFile(
      path,
      async (a) => {
        await expect(run(a, `COPY (SELECT 2 AS a) TO '${path}'`)).rejects.toThrow(/read-only/);
        await expect(run(a, 'CREATE TABLE x (a INT)')).rejects.toThrow(/read-only/);
        expect(await rows(a, 'SELECT * FROM ro')).toEqual([[1]]);
      },
      true,
    );
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});

describe('network and home folder', () => {
  it('needs an extension the user installs for URLs, and contacts nobody', async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    for (const url of [`http://127.0.0.1:${port}/x.parquet`, 'https://example.invalid/x.parquet', 's3://bucket/x.parquet']) {
      const started = performance.now();
      const error = await run(maker, `SELECT * FROM '${url}'`).catch((e: unknown) => e);
      const detail = errorDetailOf(error);
      expect(detail.message, url).toMatch(/httpfs/);
      expect(detail.hint, url).toMatch(/never downloads DuckDB extensions by itself.*INSTALL/);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
    server.close();
    expect(requests).toBe(0);
    const settings = 'SELECT name, value FROM duckdb_settings() WHERE name IN (\'autoinstall_known_extensions\', \'autoload_known_extensions\') ORDER BY name';
    expect(await rows(maker, settings)).toEqual([
      ['autoinstall_known_extensions', 'false'],
      ['autoload_known_extensions', 'false'],
    ]);
  });

  it('looks for extensions in the given folder, not the home folder', async () => {
    await expect(run(maker, 'LOAD httpfs')).rejects.toThrow(join(dir, 'extensions'));
    expect(existsSync(join(homedir(), '.duckdb'))).toBe(homeHadDuckDb);
  });

  it('opens a copied database', async () => {
    await (await newDatabase(dir, 'origin.duckdb', ['CREATE TABLE t AS SELECT 5 AS a'])).close();
    copyFileSync(join(dir, 'origin.duckdb'), join(dir, 'copy.ddb'));
    expect(await withFile(join(dir, 'copy.ddb'), (a) => rows(a, 'SELECT a FROM t'))).toEqual([[5]]);
  });
});
