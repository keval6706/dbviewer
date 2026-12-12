import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { DuckDbError } from '../../src/adapters/duckdb/errors';
import { createDuckDbFile } from '../../src/adapters/duckdb/instances';
import { QueryCancelledError } from '../../src/adapters/queryControl';
import { errorDetailOf } from '../../src/query/errorDetail';
import type { CellValue } from '../../src/shared/types';
import { buildEditStatements } from '../../src/sql/dialect';
import { duckDbSandbox, newDatabase, openAdapter, rows, run } from '../helpers/duckdbFiles';
import { runAdapterContract } from './contract';

const dir = duckDbSandbox();
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** About 10^12 row combinations: never finishes by itself. */
const ENDLESS = 'SELECT count(*) FROM range(1000000000) a(x), range(1000) b(y) WHERE x * y % 7 = 3';

runAdapterContract({
  name: 'DuckDB',
  schema: 'main',
  create: async () => {
    const path = join(dir, 'contract.duckdb');
    await createDuckDbFile(path);
    const adapter = await openAdapter(path);
    // The contract connects by itself.
    await adapter.close();
    return adapter;
  },
  ddl: [
    'CREATE TABLE ds_people (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, score INTEGER)',
    'CREATE VIEW ds_people_view AS SELECT id, name FROM ds_people',
  ],
});

describe('DuckDB queries', () => {
  let db: DuckDbAdapter;
  beforeAll(async () => {
    db = await newDatabase(dir, 'queries.duckdb', ['CREATE TABLE t (id INTEGER PRIMARY KEY, v VARCHAR)']);
  });
  afterAll(() => db.close());

  it('stops at maxRows instead of reading a huge result', async () => {
    const started = performance.now();
    const result = await run(db, 'SELECT * FROM range(100000000000)', [], 10);
    expect(result.rows).toHaveLength(10);
    expect(result.truncated).toBe(true);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(await rows(db, 'SELECT 1')).toEqual([[1]]);
  });

  it('keeps every row a data-modifying CTE inserts, even past the row limit', async () => {
    await run(db, 'CREATE TABLE many (a BIGINT)');
    const result = await run(db, 'WITH x AS (INSERT INTO many SELECT * FROM range(100000) RETURNING a) SELECT * FROM x', [], 5);
    expect(result.rows).toHaveLength(5);
    expect(result.truncated).toBe(true);
    expect(await rows(db, 'SELECT count(*) FROM many')).toEqual([[100000]]);
  });

  it('cancels a running query and stays usable', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = performance.now();
    await expect(db.query(ENDLESS, [], { maxRows: 10, signal: controller.signal })).rejects.toThrow(QueryCancelledError);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(await rows(db, 'SELECT 2')).toEqual([[2]]);
  });

  it('times out with a message that names the setting', async () => {
    await expect(db.query(ENDLESS, [], { maxRows: 10, timeoutMs: 1_000 })).rejects.toThrow(/longer than 1 s.*queryTimeoutSeconds/);
    expect(await rows(db, 'SELECT 3')).toEqual([[3]]);
  });

  it('does not block the event loop while a query runs', async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 10);
    await db.query(ENDLESS, [], { maxRows: 10, timeoutMs: 500 }).catch(() => undefined);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(20);
  });

  it('streams every row to a sink, waiting whenever the sink asks', async () => {
    let open = 0;
    let most = 0;
    let seen = 0;
    let columns: readonly string[] = [];
    const result = await db.query('SELECT range AS n FROM range(10000)', [], {
      maxRows: 3,
      sink: {
        columns: (names) => void (columns = names),
        row: async () => {
          open += 1;
          most = Math.max(most, open);
          seen += 1;
          if (seen % 1000 === 0) await new Promise((r) => setTimeout(r, 1));
          open -= 1;
        },
      },
    });
    expect({ columns, seen, most }).toEqual({ columns: ['n'], seen: 10000, most: 1 });
    expect(result).toMatchObject({ columns: ['n'], rows: [], truncated: false });
  });

  it('passes on the error of a sink that fails, and stays usable', async () => {
    const sink = { columns: () => undefined, row: () => Promise.reject(new Error('disk full')) };
    await expect(db.query('SELECT * FROM range(100000)', [], { maxRows: 1, sink })).rejects.toThrow('disk full');
    expect(await rows(db, 'SELECT 4')).toEqual([[4]]);
  });

  it('keeps duplicate column names, and runs several statements, reporting the last', async () => {
    expect(await run(db, 'SELECT 1 AS a, 2 AS a')).toMatchObject({ columns: ['a', 'a'], rows: [[1, 2]] });
    expect(await run(db, "CREATE TABLE multi (a INT); INSERT INTO multi VALUES (1), (2); SELECT sum(a) AS s FROM multi")).toMatchObject({ columns: ['s'], rows: [[3]] });
    expect(await run(db, 'SELECT 1; UPDATE multi SET a = 5')).toMatchObject({ columns: [], affectedRows: 2 });
    expect(await run(db, '-- nothing here')).toMatchObject({ columns: [], rows: [] });
  });

  it('runs PIVOT, FROM-first, SUMMARIZE and dollar-quoted text', async () => {
    await run(db, "CREATE TABLE sales AS SELECT * FROM (VALUES ('a', 1), ('b', 2)) s(k, n)");
    expect((await run(db, 'PIVOT sales ON k USING sum(n)')).rows).toEqual([[1, 2]]);
    expect((await run(db, 'FROM sales ORDER BY n')).rows).toEqual([['a', 1], ['b', 2]]);
    expect((await run(db, 'SUMMARIZE sales')).rows).toHaveLength(2);
    expect(await rows(db, 'SELECT $q$it\'s; fine$q$')).toEqual([["it's; fine"]]);
  });

  it('binds positional parameters and converts them to the type they meet', async () => {
    await run(db, "INSERT INTO t VALUES (1, 'one'), (2, NULL)");
    const params: CellValue[] = ['1', 'one'];
    expect(await rows(db, 'SELECT id FROM t WHERE id = $1 AND v = $2', params)).toEqual([[1]]);
    expect(await rows(db, 'SELECT $1 IS NULL, $2, $3, $4', [null, true, 9007199254740991, 1.5])).toEqual([[true, true, 9007199254740991, 1.5]]);
    expect(await rows(db, 'SELECT id FROM t ORDER BY id LIMIT $1', [1])).toEqual([[1]]);
    await expect(run(db, 'SELECT $1, $2', ['a'])).rejects.toThrow(/not provided/);
  });

  it('reports where an error is, in characters', async () => {
    const error = await run(db, "SELECT 'é', nope FROM t").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DuckDbError);
    const detail = errorDetailOf(error);
    expect(detail.message).toMatch(/^Binder Error: Referenced column "nope" not found/);
    expect(detail.position).toBe(13);
  });

  it('leaves the position out when it belongs to the text of a view', async () => {
    await run(db, 'CREATE TABLE base (a INT)');
    await run(db, 'CREATE VIEW broken AS SELECT a FROM base');
    await run(db, 'DROP TABLE base');
    const error = await run(db, 'SELECT 1, 2, 3, 4, 5, 6, 7, 8, 9 FROM broken').catch((e: unknown) => e);
    expect(errorDetailOf(error).position).toBeUndefined();
  });
});

describe('DuckDB editing and transactions', () => {
  let db: DuckDbAdapter;
  const table = { schema: 'main', name: 'items' };
  beforeAll(async () => {
    db = await newDatabase(dir, 'edits.duckdb', [
      "CREATE TABLE items (id INTEGER PRIMARY KEY, name VARCHAR DEFAULT 'new', price DECIMAL(10,2), seen TIMESTAMPTZ, tags VARCHAR[], attrs MAP(VARCHAR, INTEGER), s STRUCT(a INTEGER, b VARCHAR))",
      "INSERT INTO items VALUES (1, 'lamp', 10.50, '2026-01-02 03:04:05.123456+00', ['x'], MAP {'k': 1}, {'a': 1, 'b': 'y'})",
    ]);
  });
  afterAll(() => db.close());

  it('applies an update only if the loaded values are still there', async () => {
    const [row] = await rows(db, 'SELECT price, seen FROM items');
    const edit = { kind: 'update' as const, key: { id: 1 }, changes: { price: '11.25', seen: '2026-05-06 07:08:09+02' }, expected: { price: row[0], seen: row[1] } };
    const statements = buildEditStatements('duckdb', table, [edit]);
    expect(await db.executeInTransaction(statements)).toBe(1);
    expect(await rows(db, "SELECT price, seen = '2026-05-06 05:08:09+00'::TIMESTAMPTZ FROM items")).toEqual([['11.25', true]]);
    // The same edit again no longer finds the values it was made from.
    await expect(db.executeInTransaction(statements)).rejects.toThrow(/changed or deleted by someone else/);
  });

  it('saves nested values edited as JSON, and DEFAULT', async () => {
    const changes = { tags: '["a","b, \\"c\\""]', attrs: '{"k":2,"l":3}', s: '{"a":5,"b":"it\'s, {odd}"}' };
    await db.executeInTransaction(buildEditStatements('duckdb', table, [{ kind: 'update', key: { id: 1 }, changes, defaults: ['name'] }]));
    expect(await rows(db, 'SELECT name, tags, attrs, s FROM items')).toEqual([['new', '["a","b, \\"c\\""]', '{"k":2,"l":3}', '{"a":5,"b":"it\'s, {odd}"}']]);
  });

  it('keeps transactions of two adapters apart and reports a write conflict', async () => {
    const other = await openAdapter(join(dir, 'edits.duckdb'));
    await run(db, 'BEGIN');
    await run(db, "UPDATE items SET name = 'mine' WHERE id = 1");
    expect(await rows(other, 'SELECT name FROM items')).toEqual([['new']]);
    await expect(run(other, "UPDATE items SET name = 'theirs' WHERE id = 1")).rejects.toThrow(/Conflict/i);
    await run(db, 'COMMIT');
    expect(await rows(other, 'SELECT name FROM items')).toEqual([['mine']]);
    await other.close();
  });

  it('says so when COMMIT has nothing left to save after a failed statement', async () => {
    await run(db, 'BEGIN');
    await run(db, 'INSERT INTO items (id) VALUES (50)');
    await expect(run(db, 'INSERT INTO items (id) VALUES (50)')).rejects.toThrow(/duplicate key/i);
    await expect(run(db, 'COMMIT')).rejects.toThrow(/rolled back.*nothing was saved/);
    expect(await rows(db, 'SELECT count(*) FROM items WHERE id = 50')).toEqual([[0]]);
  });

  it('rolls back an open transaction when the adapter closes', async () => {
    const other = await openAdapter(join(dir, 'edits.duckdb'));
    await run(other, 'BEGIN');
    await run(other, 'DELETE FROM items');
    await other.close();
    expect(await rows(db, 'SELECT count(*) FROM items')).toEqual([[1]]);
  });

  it('closes safely while a query is running', async () => {
    const other = await openAdapter(join(dir, 'edits.duckdb'));
    const running = run(other, ENDLESS).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 100));
    await other.close();
    expect(await running).toBeInstanceOf(Error);
    expect(other.isAlive()).toBe(false);
    expect(await rows(db, 'SELECT 1')).toEqual([[1]]);
  });
});

describe('DuckDB values', () => {
  let db: DuckDbAdapter;
  beforeAll(async () => {
    db = await newDatabase(dir, 'values.duckdb');
  });
  afterAll(() => db.close());
  const value = async (sql: string): Promise<CellValue> => (await rows(db, `SELECT ${sql}`))[0][0];

  it.each<[string, CellValue]>([
    ['42::BIGINT', 42],
    ['9007199254740993::BIGINT', '9007199254740993'],
    ['170141183460469231731687303715884105727::HUGEINT', '170141183460469231731687303715884105727'],
    ['18446744073709551615::UBIGINT', '18446744073709551615'],
    ['1.50::DECIMAL(5,2)', '1.50'],
    ['3.14::FLOAT', 3.14],
    ["'nan'::DOUBLE", 'NaN'],
    ["'-inf'::DOUBLE", '-Infinity'],
    ["DATE '2026-02-03'", '2026-02-03'],
    ["DATE 'infinity'", 'infinity'],
    ["TIME '01:02:03.5'", '01:02:03.5'],
    ["TIMESTAMP '2026-02-03 04:05:06.123456'", '2026-02-03 04:05:06.123456'],
    ["TIMESTAMP_NS '2026-02-03 04:05:06.123456789'", '2026-02-03 04:05:06.123456789'],
    ["INTERVAL '1 month 2 days 3 hours'", '1 month 2 days 03:00:00'],
    ["'6a1f0c9e-1111-4222-8333-444455556666'::UUID", '6a1f0c9e-1111-4222-8333-444455556666'],
    ["'\\xFF\\x00'::BLOB", '0xff00'],
    ["'0101'::BIT", '0101'],
    ["'b'::ENUM('a', 'b')", 'b'],
    ['NULL', null],
    ['[1, 2, NULL]', '[1,2,null]'],
    ["{'a': 1, 'b': [1.55, 2.25], 'c': DATE '2026-01-01'}", '{"a":1,"b":[1.55,2.25],"c":"2026-01-01"}'],
    ["MAP {'k': 1}", '{"k":1}'],
    ['MAP {1: 2}', '{"1":2}'],
    ['union_value(n := 1)', '{"n":1}'],
    ['[9007199254740993::BIGINT]', '["9007199254740993"]'],
    ["'{\"a\": 1}'::JSON", '{"a": 1}'],
  ])('%s → %s', async (sql, expected) => {
    expect(await value(sql)).toEqual(expected);
  });

  it('shows a timestamp with time zone with the offset of that day', async () => {
    const shown = [await value("TIMESTAMPTZ '2026-01-15 12:00:00+00'"), await value("TIMESTAMPTZ '2026-07-15 12:00:00+00'")].map(String);
    expect(shown.map((text) => new Date(text.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString())).toEqual([
      '2026-01-15T12:00:00.000Z',
      '2026-07-15T12:00:00.000Z',
    ]);
  });

  it('converts every type DuckDB has without failing', async () => {
    const result = await run(db, 'SELECT * FROM test_all_types()');
    expect(result.rows).toHaveLength(3);
    expect(JSON.stringify(result.rows)).not.toContain('cannot be shown');
    expect(result.rows[2].every((cell) => cell === null)).toBe(true);
  });
});
