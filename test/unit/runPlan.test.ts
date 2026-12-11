import { describe, expect, it } from 'vitest';
import { locateErrorDetail } from '../../src/query/errorDetail';
import { planRun } from '../../src/query/runPlan';
import { splitStatements } from '../../src/sql/splitStatements';

const SCRIPT = [
  'DROP PROCEDURE IF EXISTS p;',
  '-- title: Make p',
  'DELIMITER $$',
  'CREATE PROCEDURE p()',
  'BEGIN',
  '  SELECT 1;',
  '  SELECT 2;',
  'END$$',
  'DELIMITER ;',
  '-- title: Call it',
  'CALL p();',
].join('\n');

describe('planRun', () => {
  it('splits a DELIMITER script into whole statements with document offsets and titles', () => {
    const plan = planRun(SCRIPT, { kind: 'all' }, true);
    expect(plan.map((s) => s.sql)).toEqual([
      'DROP PROCEDURE IF EXISTS p',
      'CREATE PROCEDURE p()\nBEGIN\n  SELECT 1;\n  SELECT 2;\nEND',
      '-- title: Call it\nCALL p()',
    ]);
    for (const s of plan) {
      expect(SCRIPT.startsWith(s.sql, s.offset)).toBe(true);
    }
    expect(plan.map((s) => s.title)).toEqual([undefined, 'Make p', 'Call it']);
  });

  it('runs the statement at the cursor as the splitter found it, without splitting its body', () => {
    const plan = planRun(SCRIPT, { kind: 'cursor', offset: SCRIPT.indexOf('SELECT 2') }, true);
    expect(plan).toHaveLength(1);
    expect(plan[0].sql).toMatch(/^CREATE PROCEDURE p\(\)[\s\S]*END$/);
    expect(plan[0].offset).toBe(SCRIPT.indexOf('CREATE PROCEDURE'));
    expect(plan[0].title).toBe('Make p');
  });

  it('runs a code lens range as one statement at its document offset', () => {
    const spans = splitStatements(SCRIPT, true);
    const create = spans[1];
    const plan = planRun(SCRIPT, { kind: 'range', start: create.start, end: create.end }, true);
    expect(plan).toEqual([{ sql: create.text, offset: create.start, title: 'Make p' }]);
  });

  it('keeps the title comment above the statement for cursor runs', () => {
    const doc = 'select 1;\n-- title: All rows\nselect id from many;\n';
    const [planned] = planRun(doc, { kind: 'cursor', offset: doc.indexOf('from many') }, false);
    expect(planned.title).toBe('All rows');
  });

  it('places a selection statement and maps a PostgreSQL error position to its line', () => {
    const doc = 'select 0;\n\nselect 1;\nselect nope\n  from missing;\n';
    const start = doc.indexOf('select 1');
    const plan = planRun(doc, { kind: 'selection', start, end: doc.length }, false);
    expect(plan.map((s) => s.sql)).toEqual(['select 1', 'select nope\n  from missing']);
    const second = plan[1];
    // PostgreSQL reports `missing` at character 21 of the second statement.
    const position = second.sql.indexOf('missing') + 1;
    const { detail, offset } = locateErrorDetail(doc, { message: 'relation "missing" does not exist', position }, second, second.sql);
    expect(offset).toBe(doc.indexOf('missing'));
    expect(detail).toMatchObject({ line: 5, column: 8 });
  });

  it('reruns the same statements, finding them again after the document moved', () => {
    const doc = 'select 1;\n-- title: Two\nselect 2;';
    const plan = planRun(doc, { kind: 'all' }, false);
    const edited = `-- new line\n${doc}`;
    const rerun = planRun(edited, { kind: 'statements', statements: plan }, false);
    expect(rerun.map((s) => s.sql)).toEqual(plan.map((s) => s.sql));
    expect(rerun.map((s) => s.title)).toEqual(plan.map((s) => s.title));
    expect(rerun.every((s) => s.offset !== undefined && edited.startsWith(s.sql, s.offset))).toBe(true);
    expect(planRun('other', { kind: 'statements', statements: plan }, false)[0].offset).toBeUndefined();
  });
});
