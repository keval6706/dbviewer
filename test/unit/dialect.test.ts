import { describe, expect, it } from 'vitest';
import {
  buildEditStatements,
  buildSelectPage,
  qualifiedName,
  quoteIdent,
  renderForPreview,
} from '../../src/sql/dialect';

const users = { schema: 'public', name: 'users' };

describe('quoteIdent', () => {
  it('doubles embedded quotes for each dialect', () => {
    expect(quoteIdent('postgres', 'we"ird')).toBe('"we""ird"');
    expect(quoteIdent('sqlite', 'a b')).toBe('"a b"');
    expect(quoteIdent('mysql', 'we`ird')).toBe('`we``ird`');
  });

  it('rejects empty and NUL identifiers', () => {
    expect(() => quoteIdent('postgres', '')).toThrow();
    expect(() => quoteIdent('postgres', 'a\0b')).toThrow();
  });
});

describe('qualifiedName', () => {
  it('omits the main schema for SQLite', () => {
    expect(qualifiedName('sqlite', { schema: 'main', name: 't' })).toBe('"t"');
    expect(qualifiedName('mysql', { schema: 'shop', name: 't' })).toBe('`shop`.`t`');
  });
});

describe('buildSelectPage', () => {
  it('adds order, limit and offset', () => {
    const sql = buildSelectPage('postgres', users, {
      limit: 50,
      offset: 100,
      orderBy: { column: 'id', descending: true },
    });
    expect(sql).toBe('SELECT * FROM "public"."users" ORDER BY "id" DESC LIMIT 50 OFFSET 100');
  });

  it('appends primary-key tiebreakers without repeating the sort column', () => {
    expect(buildSelectPage('postgres', users, { limit: 5, offset: 0, tiebreak: ['id'] })).toBe(
      'SELECT * FROM "public"."users" ORDER BY "id" ASC LIMIT 5 OFFSET 0',
    );
    expect(
      buildSelectPage('mysql', users, {
        limit: 5,
        offset: 0,
        orderBy: { column: 'name', descending: true },
        tiebreak: ['name', 'id'],
      }),
    ).toBe('SELECT * FROM `public`.`users` ORDER BY `name` DESC, `id` ASC LIMIT 5 OFFSET 0');
  });

  it('marks updates and deletes as needing an existing row', () => {
    const [update, insert, del] = buildEditStatements('postgres', users, [
      { kind: 'update', key: { id: 1 }, changes: { name: 'x' } },
      { kind: 'insert', values: { name: 'y' } },
      { kind: 'delete', key: { id: 2 } },
    ]);
    expect([update.mustAffectRow, insert.mustAffectRow, del.mustAffectRow]).toEqual([true, undefined, true]);
  });

  it('rejects invalid paging', () => {
    expect(() => buildSelectPage('postgres', users, { limit: 0, offset: 0 })).toThrow();
    expect(() => buildSelectPage('postgres', users, { limit: 10, offset: -1 })).toThrow();
    expect(() => buildSelectPage('postgres', users, { limit: 1.5, offset: 0 })).toThrow();
  });
});

describe('buildEditStatements', () => {
  it('builds a parameterized update with numbered placeholders for Postgres', () => {
    const [stmt] = buildEditStatements('postgres', users, [
      { kind: 'update', key: { id: 7 }, changes: { name: 'Ann', email: null } },
    ]);
    expect(stmt.sql).toBe('UPDATE "public"."users" SET "name" = $1, "email" = $2 WHERE "id" = $3');
    expect(stmt.params).toEqual(['Ann', null, 7]);
  });

  it('uses IS NULL for null key values and skips their parameters', () => {
    const [stmt] = buildEditStatements('mysql', users, [
      { kind: 'delete', key: { a: 1, b: null, c: 'x' } },
    ]);
    expect(stmt.sql).toBe('DELETE FROM `public`.`users` WHERE `a` = ? AND `b` IS NULL AND `c` = ?');
    expect(stmt.params).toEqual([1, 'x']);
  });

  it('numbers Postgres where-placeholders correctly when a key value is null', () => {
    const [stmt] = buildEditStatements('postgres', users, [
      { kind: 'update', key: { a: null, b: 2 }, changes: { name: 'z' } },
    ]);
    expect(stmt.sql).toBe('UPDATE "public"."users" SET "name" = $1 WHERE "a" IS NULL AND "b" = $2');
    expect(stmt.params).toEqual(['z', 2]);
  });

  it('adds the loaded values of changed cells to the WHERE clause, so concurrent changes are caught', () => {
    const [pg] = buildEditStatements('postgres', users, [
      { kind: 'update', key: { id: 7 }, changes: { name: 'B', score: 3 }, expected: { name: 'A', score: null } },
    ]);
    expect(pg.sql).toBe('UPDATE "public"."users" SET "name" = $1, "score" = $2 WHERE "name" = $3 AND "score" IS NULL AND "id" = $4');
    expect(pg.params).toEqual(['B', 3, 'A', 7]);
    expect(pg.mustAffectRow).toBe(true);
    const [my] = buildEditStatements('mysql', users, [
      { kind: 'update', key: { id: 7 }, changes: { id: 8 }, expected: { id: 7 } },
    ]);
    // The key column is addressed once, by its key value.
    expect(my.sql).toBe('UPDATE `public`.`users` SET `id` = ? WHERE `id` = ?');
    expect(my.params).toEqual([8, 7]);
  });

  it('builds inserts, including empty ones per dialect', () => {
    const [full] = buildEditStatements('sqlite', { schema: 'main', name: 't' }, [
      { kind: 'insert', values: { a: 1, b: 'two' } },
    ]);
    expect(full.sql).toBe('INSERT INTO "t" ("a", "b") VALUES (?, ?)');

    const [pgEmpty] = buildEditStatements('postgres', users, [{ kind: 'insert', values: {} }]);
    expect(pgEmpty.sql).toBe('INSERT INTO "public"."users" DEFAULT VALUES');

    const [myEmpty] = buildEditStatements('mysql', users, [{ kind: 'insert', values: {} }]);
    expect(myEmpty.sql).toBe('INSERT INTO `public`.`users` () VALUES ()');
  });

  it('refuses keyless updates and deletes', () => {
    expect(() => buildEditStatements('postgres', users, [{ kind: 'delete', key: {} }])).toThrow(/row key/);
    expect(() =>
      buildEditStatements('postgres', users, [{ kind: 'update', key: {}, changes: { a: 1 } }]),
    ).toThrow(/row key/);
    expect(() =>
      buildEditStatements('postgres', users, [{ kind: 'update', key: { id: 1 }, changes: {} }]),
    ).toThrow(/no changed/);
  });

  it('never puts values into SQL text', () => {
    const [stmt] = buildEditStatements('postgres', users, [
      { kind: 'update', key: { id: 1 }, changes: { name: "x'; DROP TABLE users; --" } },
    ]);
    expect(stmt.sql).not.toContain('DROP');
  });
});

describe('renderForPreview', () => {
  it('inlines escaped literals for display', () => {
    const preview = renderForPreview('postgres', {
      sql: 'UPDATE t SET a = $1, b = $2, c = $3 WHERE id = $4',
      params: ["O'Brien", null, true, 10],
    });
    expect(preview).toBe("UPDATE t SET a = 'O''Brien', b = NULL, c = TRUE WHERE id = 10");
  });

  it('handles question-mark placeholders', () => {
    expect(renderForPreview('mysql', { sql: 'DELETE FROM t WHERE a = ? AND b = ?', params: [1, 'x'] })).toBe(
      "DELETE FROM t WHERE a = 1 AND b = 'x'",
    );
  });
});
