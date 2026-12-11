import { describe, expect, it } from 'vitest';
import { buildEditStatements, renderForPreview } from '../../src/sql/dialect';
import { validateEdits } from '../../src/sql/validateEdits';

const table = { schema: 'public', name: 'users' };
const columns = ['id', 'name', 'score'];

describe('DEFAULT in updates', () => {
  it('validates columns set to DEFAULT', () => {
    const [edit] = validateEdits(
      [{ kind: 'update', key: { id: 1 }, changes: {}, defaults: ['score'], expected: { score: 3 } }],
      columns,
      ['id'],
    );
    expect(edit).toEqual({ kind: 'update', key: { id: 1 }, changes: {}, defaults: ['score'], expected: { score: 3 } });
  });

  it('rejects unknown, duplicated or conflicting DEFAULT columns', () => {
    const run = (defaults: unknown, changes: object = {}) =>
      validateEdits([{ kind: 'update', key: { id: 1 }, changes, defaults }], columns, ['id']);
    expect(() => run(['evil'])).toThrow(/Unknown column "evil"/);
    expect(() => run('score')).toThrow(/DEFAULT columns must be a list/);
    expect(() => run(['score', 'score'])).toThrow(/more than once/);
    expect(() => run(['score'], { score: 1 })).toThrow(/both a value and DEFAULT/);
    expect(() => run([])).toThrow(/no changed cells/);
  });

  it('writes the DEFAULT keyword without a parameter on PostgreSQL', () => {
    const [statement] = buildEditStatements('postgres', table, [
      { kind: 'update', key: { id: 7 }, changes: { name: 'Ann' }, defaults: ['score'], expected: { score: 2 } },
    ]);
    expect(statement.sql).toBe('UPDATE "public"."users" SET "name" = $1, "score" = DEFAULT WHERE "score" = $2 AND "id" = $3');
    expect(statement.params).toEqual(['Ann', 2, 7]);
    expect(renderForPreview('postgres', statement)).toContain('"score" = DEFAULT');
  });

  it('writes the DEFAULT keyword on MySQL', () => {
    const [statement] = buildEditStatements('mysql', { schema: 'db', name: 'users' }, [
      { kind: 'update', key: { id: 7 }, changes: {}, defaults: ['score'] },
    ]);
    expect(statement.sql).toBe('UPDATE `db`.`users` SET `score` = DEFAULT WHERE `id` = ?');
    expect(statement.params).toEqual([7]);
  });

  it('refuses DEFAULT in updates on SQLite, which does not support it', () => {
    expect(() =>
      buildEditStatements('sqlite', { schema: 'main', name: 'users' }, [{ kind: 'update', key: { id: 7 }, changes: {}, defaults: ['score'] }]),
    ).toThrow(/SQLite/);
  });
});
