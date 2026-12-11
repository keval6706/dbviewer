/**
 * The Run path with both statement planning (DELIMITER, routine bodies, cursor statement, offsets
 * and `-- title:` tab names) and server messages / error positions, against real databases.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { bindAllParameters, parameterSpecs } from '../../src/features/parameters/namedParameters';
import { writeQueryToFile } from '../../src/features/runToFile/writeToFile';
import { errorDetailOf, locateErrorDetail } from '../../src/query/errorDetail';
import { planRun, type RunTarget } from '../../src/query/runPlan';
import type { CellValue, QueryErrorDetail, QueryResult, ServerMessage } from '../../src/shared/types';
import { MY, PG } from './targets';

interface Ran {
  readonly title: string | undefined;
  readonly sql: string;
  readonly result: QueryResult;
  readonly messages: readonly ServerMessage[];
}

interface RunOutcome {
  readonly ran: readonly Ran[];
  readonly error?: QueryErrorDetail;
}

/** What QueryRunner.run does: plan, bind, run each statement collecting its messages, place an error. */
async function run(adapter: DatabaseAdapter, document: string, target: RunTarget, values: Record<string, CellValue> = {}): Promise<RunOutcome> {
  const planned = planRun(document, target, adapter.dialect === 'mysql');
  const bound = bindAllParameters(planned.map((s) => s.sql), adapter.dialect, values);
  const ran: Ran[] = [];
  for (const [index, statement] of planned.entries()) {
    const messages: ServerMessage[] = [];
    try {
      const result = await adapter.query(bound[index].sql, bound[index].params, { maxRows: 100, onMessage: (m) => messages.push(m) });
      ran.push({ title: statement.title, sql: statement.sql, result, messages });
    } catch (error) {
      return { ran, error: locateErrorDetail(document, errorDetailOf(error), statement, bound[index].sql).detail };
    }
  }
  return { ran };
}

const dir = mkdtempSync(join(tmpdir(), 'ds-run-plan-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('MySQL DELIMITER scripts through the Run path', () => {
  const my = new MysqlAdapter({ ...MY });
  const SCRIPT = [
    'DROP TABLE IF EXISTS ds_rp_items;',
    'CREATE TABLE ds_rp_items (id INT PRIMARY KEY, label VARCHAR(20));',
    'DROP PROCEDURE IF EXISTS ds_rp_fill;',
    '-- title: Create the procedure',
    'DELIMITER $$',
    'CREATE PROCEDURE ds_rp_fill(n INT)',
    'BEGIN',
    '  DECLARE i INT DEFAULT 1;',
    '  WHILE i <= n DO',
    "    INSERT INTO ds_rp_items VALUES (i, CONCAT('item ', i));",
    '    SET i = i + 1;',
    '  END WHILE;',
    '  SELECT id, label FROM ds_rp_items ORDER BY id;',
    '  SELECT COUNT(*) AS total FROM ds_rp_items;',
    'END$$',
    'DELIMITER ;',
    '-- title: Fill three',
    'CALL ds_rp_fill(3);',
    '-- title: Warned',
    'DROP TABLE IF EXISTS ds_rp_not_there;',
  ].join('\n');

  beforeAll(() => my.connect());
  afterAll(async () => {
    await my.query('DROP PROCEDURE IF EXISTS ds_rp_fill', [], { maxRows: 1 });
    await my.query('DROP TABLE IF EXISTS ds_rp_items', [], { maxRows: 1 });
    await my.close();
  });

  it('runs the whole script with tab titles, the CALL result and warnings', async () => {
    const { ran, error } = await run(my, SCRIPT, { kind: 'all' });
    expect(error).toBeUndefined();
    expect(ran.map((r) => r.title)).toEqual([undefined, undefined, undefined, 'Create the procedure', 'Fill three', 'Warned']);
    expect(ran.some((r) => /delimiter/i.test(r.sql))).toBe(false);
    const call = ran[4].result;
    // The last result set of the CALL, not the status packet that ends it.
    expect(call.columns).toEqual(['total']);
    expect(String(call.rows[0][0])).toBe('3');
    expect(ran[5].messages).toEqual([expect.objectContaining({ severity: 'Note', code: '1051' })]);
  });

  it('runs the statement at the cursor (inside the routine body) as one statement', async () => {
    await my.query('DROP PROCEDURE ds_rp_fill', [], { maxRows: 1 });
    const offset = SCRIPT.indexOf('SET i = i + 1');
    const { ran, error } = await run(my, SCRIPT, { kind: 'cursor', offset });
    expect(error).toBeUndefined();
    expect(ran).toHaveLength(1);
    expect(ran[0].title).toBe('Create the procedure');
    expect(ran[0].sql).toMatch(/^CREATE PROCEDURE ds_rp_fill[\s\S]*END$/);
  });

  it('runs ? parameters and streams only the first result set of a CALL to a file', async () => {
    const document = '-- title: Some\nSELECT id, label FROM ds_rp_items WHERE id >= ? ORDER BY id;';
    const [statement] = planRun(document, { kind: 'cursor', offset: document.indexOf('WHERE') }, true);
    expect(statement.title).toBe('Some');
    expect(parameterSpecs([statement.sql], 'mysql').map((s) => s.label)).toEqual(['?1']);
    const [bound] = bindAllParameters([statement.sql], 'mysql', { '?1': '2' });
    const path = join(dir, 'some.csv');
    const outcome = await writeQueryToFile(my, { sql: bound.sql, params: bound.params, filePath: path, format: 'csv', sheetName: 'Some', signal: new AbortController().signal });
    expect(outcome.rows).toBe(2);
    expect(readFileSync(path, 'utf8').trimEnd().split('\r\n')).toEqual(['id,label', '2,item 2', '3,item 3']);

    const callPath = join(dir, 'call.csv');
    await my.query('DELETE FROM ds_rp_items', [], { maxRows: 1 });
    const call = await writeQueryToFile(my, { sql: 'CALL ds_rp_fill(2)', params: [], filePath: callPath, format: 'csv', sheetName: 'Call', signal: new AbortController().signal });
    expect(call.rows).toBe(2);
    expect(readFileSync(callPath, 'utf8').trimEnd().split('\r\n')).toEqual(['id,label', '1,item 1', '2,item 2']);
  });
});

describe('PostgreSQL error positions through the Run path', () => {
  const pg = new PostgresAdapter(PG);
  beforeAll(() => pg.connect());
  afterAll(() => pg.close());

  const DOCUMENT = ['select 0;', '', '-- title: First', 'select 1 as one;', 'select 2,', '       nope_column', '  from (select 1) t;'].join('\n');

  it('maps an error in the second statement of a selection to its line and column', async () => {
    const start = DOCUMENT.indexOf('-- title: First');
    const { ran, error } = await run(pg, DOCUMENT, { kind: 'selection', start, end: DOCUMENT.length });
    expect(ran.map((r) => r.title)).toEqual(['First']);
    expect(error).toMatchObject({ sqlState: '42703', line: 6, column: 8 });
  });

  it('maps an error in a whole-file run and a code lens range', async () => {
    const whole = await run(pg, DOCUMENT, { kind: 'all' });
    expect(whole.ran).toHaveLength(2);
    expect(whole.error).toMatchObject({ line: 6, column: 8 });
    const start = DOCUMENT.indexOf('select 2');
    const lens = await run(pg, DOCUMENT, { kind: 'range', start, end: DOCUMENT.indexOf(';', start) });
    expect(lens.error).toMatchObject({ line: 6, column: 8 });
  });

  it('collects notices per statement and binds $1', async () => {
    const document = `DO $$ BEGIN RAISE NOTICE 'hi'; END $$;\nselect $1::int + 1 as n;`;
    const { ran, error } = await run(pg, document, { kind: 'all' }, { $1: '41' });
    expect(error).toBeUndefined();
    expect(ran[0].messages.map((m) => m.message)).toEqual(['hi']);
    expect(ran[1].messages).toEqual([]);
    expect(String(ran[1].result.rows[0][0])).toBe('42');
  });
});
