/**
 * Routine bodies (BEGIN … END, DELIMITER) and $1 / ? parameters through the same split and bind
 * steps the editor's Run uses, against real databases.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { bindAllParameters, parameterNames } from '../../src/features/parameters/namedParameters';
import { buildStatements } from '../../src/features/scripts/scriptStatements';
import type { CellValue, QueryResult } from '../../src/shared/types';
import { splitStatements, statementAt } from '../../src/sql/splitStatements';
import { isReadOnlyStatement } from '../../src/sql/statementSafety';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };

/** What Run does with a whole file: split, bind, run each statement; the last result comes back. */
async function runText(adapter: DatabaseAdapter, text: string, values: Record<string, CellValue> = {}): Promise<QueryResult[]> {
  const statements = splitStatements(text, adapter.dialect === 'mysql').map((s) => s.text);
  const bound = bindAllParameters(statements, adapter.dialect, values);
  const results: QueryResult[] = [];
  for (const statement of bound) {
    results.push(await adapter.query(statement.sql, statement.params, opts));
  }
  return results;
}

describe('MySQL routines and ? parameters', () => {
  const my = new MysqlAdapter({ ...MY });
  const cleanup = ['DROP PROCEDURE IF EXISTS ds_rt_fill', 'DROP PROCEDURE IF EXISTS ds_rt_cursor', 'DROP PROCEDURE IF EXISTS ds_rt_delim', 'DROP TABLE IF EXISTS ds_rt_items'];

  beforeAll(async () => {
    await my.connect();
    for (const sql of cleanup) await my.query(sql, [], opts);
  });
  afterAll(async () => {
    for (const sql of cleanup) await my.query(sql, [], opts).catch(() => undefined);
    await my.close();
  });

  it('creates and calls a procedure with DECLARE, IF and LOOP without DELIMITER', async () => {
    const script = `
      CREATE TABLE ds_rt_items (n INT, label VARCHAR(20));
      CREATE PROCEDURE ds_rt_fill(IN upto INT)
      fill: BEGIN
        DECLARE i INT DEFAULT 0;
        IF upto IS NULL OR upto < 1 THEN
          LEAVE fill;
        END IF;
        counting: LOOP
          SET i = i + 1;
          INSERT INTO ds_rt_items VALUES (i, CASE WHEN i % 2 = 0 THEN 'even;' ELSE 'odd' END);
          IF i >= upto THEN LEAVE counting; END IF;
        END LOOP counting;
      END fill;
      CALL ds_rt_fill(4);
      SELECT COUNT(*), SUM(label = 'even;') FROM ds_rt_items;`;
    expect(splitStatements(script, true)).toHaveLength(4);
    const results = await runText(my, script);
    expect(results.at(-1)?.rows).toEqual([['4', '2']]);
    expect(isReadOnlyStatement(splitStatements(script, true)[1].text, true)).toBe(false);
  });

  it('runs a DELIMITER script like the mysql client', async () => {
    const script = [
      'DELIMITER $$',
      'CREATE PROCEDURE ds_rt_delim() BEGIN SELECT 1; SELECT 2 AS two; END$$',
      'DELIMITER ;',
      'CALL ds_rt_delim();',
    ].join('\n');
    const results = await runText(my, script);
    expect(results.at(-1)?.columns).toEqual(['two']);
  });

  it('runs the statement under the cursor as one statement', async () => {
    const text = "SELECT 1;\nCREATE PROCEDURE ds_rt_cursor() BEGIN SELECT 'x;'; END;\nSELECT 2;";
    const span = statementAt(splitStatements(text, true), text.indexOf("'x;'"));
    expect(span?.text).toBe("CREATE PROCEDURE ds_rt_cursor() BEGIN SELECT 'x;'; END");
    await my.query(span?.text ?? '', [], opts);
    expect((await my.query('CALL ds_rt_cursor()', [], opts)).rows).toEqual([['x;']]);
    await my.query('DROP PROCEDURE ds_rt_cursor', [], opts);
  });

  it('binds ? parameters, keeping a ? inside a string literal', async () => {
    const text = "SELECT ? AS a, 'why?' AS q, :b AS b, ? IS NULL AS n";
    expect(parameterNames([text], 'mysql')).toEqual(['?1', 'b', '?2']);
    const [result] = await runText(my, text, { '?1': "it's", b: 'B', '?2': null });
    expect(result.rows).toEqual([["it's", 'why?', 'B', '1']]);
  });

  it('binds ? parameters through the driver when there is no stray ?', async () => {
    const [result] = await runText(my, 'SELECT ? AS a, ? AS b', { '?1': 'x', '?2': 'y' });
    expect(result.rows).toEqual([['x', 'y']]);
  });
});

describe('PostgreSQL BEGIN ATOMIC and $n parameters', () => {
  const pg = new PostgresAdapter({ ...PG });

  beforeAll(async () => {
    await pg.connect();
    await pg.query('DROP FUNCTION IF EXISTS ds_rt_add_one(int)', [], opts);
  });
  afterAll(async () => {
    await pg.query('DROP FUNCTION IF EXISTS ds_rt_add_one(int)', [], opts).catch(() => undefined);
    await pg.close();
  });

  it('creates and calls a BEGIN ATOMIC function', async () => {
    const script = `
      CREATE FUNCTION ds_rt_add_one(a int) RETURNS int LANGUAGE sql
      BEGIN ATOMIC
        SELECT CASE WHEN a IS NULL THEN 0 ELSE a + 1 END;
      END;
      SELECT ds_rt_add_one(41);`;
    const results = await runText(pg, script);
    expect(results).toHaveLength(2);
    expect(results[1].rows).toEqual([[42]]);
  });

  it('binds $n parameters and leaves jsonb ? operators alone', async () => {
    const text = `SELECT $2::int + $1::int AS total, '{"k":1}'::jsonb ? 'k' AS has_k, '{"a":1}'::jsonb ?| array['a'] AS any_a, :x AS x`;
    expect(parameterNames([text], 'postgres')).toEqual(['$2', '$1', 'x']);
    const [result] = await runText(pg, text, { $1: '1', $2: '2', x: 'named' });
    expect(result.rows).toEqual([[3, true, true, 'named']]);
  });
});

describe('SQLite triggers and ? parameters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-routines-'));
  const file = join(dir, 'routines.db');
  writeFileSync(file, '');
  const lite = new SqliteAdapter({ filePath: file, wasmPath: join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm') });

  beforeAll(() => lite.connect());
  afterAll(async () => {
    await lite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates a trigger with a BEGIN … END body from a script', async () => {
    const script = `
      CREATE TABLE items (id INTEGER PRIMARY KEY, qty INTEGER);
      CREATE TABLE log (item INTEGER, note TEXT);
      CREATE TRIGGER items_ai AFTER INSERT ON items BEGIN
        INSERT INTO log VALUES (NEW.id, 'added;');
        UPDATE log SET note = note || CASE WHEN NEW.qty > 1 THEN ' many' ELSE ' one' END WHERE item = NEW.id;
      END;
      INSERT INTO items VALUES (?, ?);
      SELECT item, note FROM log;`;
    // Run Script splits the same way.
    expect(buildStatements([{ name: 's.sql', text: script }], false).statements).toHaveLength(5);
    const results = await runText(lite, script, { '?1': '7', '?2': '3' });
    expect(results.at(-1)?.rows).toEqual([[7, 'added; many']]);
  });

  it('binds numbered ?NNN parameters', async () => {
    const [result] = await runText(lite, "SELECT ?2 || ?1 || '?', ?2", { '?1': 'a', '?2': 'b' });
    expect(result.rows).toEqual([['ba?', 'b']]);
  });
});
