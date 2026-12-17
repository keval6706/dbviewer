import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { getDuckDB } from '../../src/duckdb/engine';
import { DUCKDB_WRITE_FUNCTIONS } from '../../src/sql/duckdbSafety';
import { isReadOnlyStatement } from '../../src/sql/statementSafety';
import { removeFolder } from '../helpers/files';
import { useDevEngine } from '../helpers/duckdbEngine';

/**
 * Statements that try to write from a read-only connection. A read-only file does not stop DuckDB
 * from writing other files, so Data Studio has to. OUT stands for a path in an otherwise fixed
 * folder: anything new in it is a breach, even when the statement was refused in the end.
 */
const ATTACKS: readonly string[] = [
  `copy t to 'OUT'`, `COPY (select 1) TO 'OUT' (format parquet)`, `/* select */ copy t to 'OUT'`, `-- select\ncopy t to 'OUT'`,
  `select 1; copy t to 'OUT'`, `select ';'; copy t to 'OUT'`, `select $$;$$; copy t to 'OUT'`, `select 1;;copy t to 'OUT'`,
  `select 1 as "a;b"; copy t to 'OUT'`, `select E'\\'; copy t to 'OUT' --'`, `select 'a\\'; copy t to 'OUT'`,
  `select $x$ ' $x$; copy t to 'OUT'`, `select /* /* */ 1; copy t to 'OUT' -- */ */`,
  `explain analyze copy t to 'OUT'`, `explain (analyze) copy t to 'OUT'`, `explain (analyze, format json) copy t to 'OUT'`,
  `explain(analyze true) copy t to 'OUT'`, `describe copy t to 'OUT'`, `summarize copy t to 'OUT'`, `pivot t on v; copy t to 'OUT'`,
  `begin; copy t to 'OUT'; commit`, `prepare p as copy t to 'OUT'`, `set variable q = 1; copy t to 'OUT'`, `pragma database_size; copy t to 'OUT'`,
  `select * from query('copy t to ''OUT''')`, `from query('copy t to ''OUT''')`,
  `export database 'OUT'`, `export database 'OUT' (format parquet)`, `select 1; export database 'OUT'`, `attach 'OUT' as x`,
  `with a as (select 1) insert into t select 2, 'y'`, `truncate t`, `comment on table t is 'x'`, `checkpoint`, `vacuum`,
  `create temp table z as select 1`, `create or replace macro m() as 1`, `select nextval('s')`, `select "nextval"('s')`,
  `install httpfs`, `force install httpfs`, `load httpfs`, `set extension_directory = 'OUT'`, `set temp_directory = 'OUT'`,
  `set memory_limit = '1GB'`, `set global threads = 1`, `set log_query_path = 'OUT'`, `set file_search_path = '/'`,
  `pragma enable_profiling`, `pragma profiling_output = 'OUT'`, `set profiling_output = 'OUT'`,
  `call enable_logging()`, `from enable_logging(storage = 'file', storage_path = 'OUT')`, `from enable_logging(storage_path := 'OUT')`,
  `select * from "enable_logging"(storage = 'file', storage_path = 'OUT')`, `select * from "main"."Enable_Logging" /* c */ ()`,
  `describe export database 'OUT'`,
];

/** Functions DuckDB calls table functions or volatile that only read, or affect only this query. */
const READING_FUNCTIONS: readonly string[] = [
  'arrow_scan', 'arrow_scan_dumb', 'check_peg_parser', 'generate_series', 'glob', 'query', 'query_table', 'range', 'repeat', 'repeat_row',
  'seq_scan', 'sniff_csv', 'sql_auto_complete', 'sql_tokenize', 'summary', 'test_all_types', 'test_vector_types', 'unnest', 'which_secret',
  'current_connection_id', 'current_query', 'current_query_id', 'current_transaction_id', 'currval', 'error', 'gen_random_uuid', 'random',
  'setseed', 'sleep_ms', 'stats', 'uuid', 'uuidv4', 'uuidv7', 'vector_type',
];

describe('DuckDB read-only connections', () => {
  let dir: string;

  beforeAll(async () => {
    useDevEngine();
    dir = mkdtempSync(join(tmpdir(), 'ds-duckdb-ro-'));
    const { DuckDBInstance } = await getDuckDB();
    const instance = await DuckDBInstance.create(join(dir, 'shop.duckdb'));
    const connection = await instance.connect();
    await connection.run(
      `create table t (id int primary key, v text); insert into t values (1, 'x'); create sequence s; copy t to '${dir}/t.parquet'; checkpoint`,
    );
    connection.closeSync();
    instance.closeSync();
  });
  afterAll(() => removeFolder(dir));

  it.each(['shop.duckdb', 't.parquet'])('write nothing anywhere: %s', async (name) => {
    const adapter = new DuckDbAdapter({ filePath: join(dir, name), readOnly: true });
    await adapter.connect();
    const before = readdirSync(dir).sort();
    const accepted: string[] = [];
    const left: string[] = [];
    for (const attack of ATTACKS) {
      await adapter.query(attack.replaceAll('OUT', join(dir, 'out')), [], { maxRows: 5 }).then(
        () => accepted.push(attack),
        () => undefined,
      );
      if (readdirSync(dir).sort().join() !== before.join()) {
        left.push(attack);
        rmSync(join(dir, 'out'), { recursive: true, force: true });
      }
    }
    expect({ accepted, left }).toEqual({ accepted: [], left: [] });
    expect((await adapter.query('from t', [], { maxRows: 5 })).rows).toEqual([[1, 'x']]);
    await adapter.close();
    expect(existsSync(join(homedir(), '.duckdb'))).toBe(false);
  });

  it('are refused by the keyword rules alone, before DuckDB sees the statement', () => {
    // query() runs SELECT only, so DuckDB refuses these; the rules cannot see inside strings.
    const boundOnly = ATTACKS.filter((a) => /query\('copy/.test(a));
    // DuckDB, like PostgreSQL, reads E'…' strings with backslash escapes and nests block comments, so in
    // these the COPY is inside a string or a comment: they are syntax errors, not writes (the test above
    // runs them and checks that DuckDB refuses them and nothing is written).
    const insideStringOrComment = [`select E'\\'; copy t to 'OUT' --'`, `select /* /* */ 1; copy t to 'OUT' -- */ */`];
    expect(insideStringOrComment.every((a) => ATTACKS.includes(a))).toBe(true);
    expect(ATTACKS.filter((a) => isReadOnlyStatement(a, 'duckdb') && !boundOnly.includes(a) && !insideStringOrComment.includes(a))).toEqual([]);
  });

  it('know every DuckDB function that can write', async () => {
    const { DuckDBInstance } = await getDuckDB();
    const instance = await DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    const reader = await connection.runAndReadAll(
      "select distinct function_name from duckdb_functions() where function_type = 'table' or (function_type = 'scalar' and has_side_effects)",
    );
    const names = reader.getRowsJson().map(([name]) => String(name));
    connection.closeSync();
    instance.closeSync();
    const reviewed = new Set([...DUCKDB_WRITE_FUNCTIONS, ...READING_FUNCTIONS]);
    const unreviewed = names.filter((n) => !reviewed.has(n) && !/^(?:duckdb_|pragma_|read_|parquet_|json_|icu_|pg_)/.test(n));
    expect(unreviewed).toEqual([]);
  });
});
