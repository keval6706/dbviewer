import { describe, expect, it } from 'vitest';
import { blankCommentsAndStrings, findMissingWhere, isReadOnlyStatement, isSchemaChange } from '../../src/sql/statementSafety';

describe('isReadOnlyStatement', () => {
  it.each([
    'SELECT * FROM t',
    '  -- comment\n select 1',
    "SELECT 'delete from x' AS s",
    'WITH a AS (SELECT 1) SELECT * FROM a',
    'EXPLAIN SELECT 1',
    'SHOW TABLES',
    'DESCRIBE t',
    'PRAGMA table_info(t)'.replace('(t)', ''),
    'VALUES (1), (2)',
    '',
  ])('reads: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(true);
  });

  it.each([
    'UPDATE t SET a = 1',
    'insert into t values (1)',
    'DELETE FROM t',
    'WITH gone AS (DELETE FROM t RETURNING *) SELECT * FROM gone',
    'EXPLAIN ANALYZE DELETE FROM t',
    'SELECT * INTO backup FROM t',
    'CREATE TABLE x (id int)',
    'DROP TABLE x',
    'SET default_transaction_read_only = off',
    'PRAGMA foreign_keys = OFF',
    'CALL do_things()',
    'VACUUM',
  ])('writes: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(false);
  });
});

describe('findMissingWhere', () => {
  it('flags UPDATE and DELETE without WHERE', () => {
    expect(findMissingWhere('UPDATE users SET active = false')).toEqual({ kind: 'UPDATE', table: 'users' });
    expect(findMissingWhere('delete from "public"."orders"')).toEqual({ kind: 'DELETE', table: '"public"."orders"' });
    expect(findMissingWhere('WITH x AS (SELECT 1) DELETE FROM t')).toEqual({ kind: 'DELETE', table: 't' });
  });

  it('accepts statements with a WHERE, and ignores the word in strings or comments', () => {
    expect(findMissingWhere('UPDATE users SET a = 1 WHERE id = 2')).toBeNull();
    expect(findMissingWhere('DELETE FROM t\nWHERE id IN (1, 2)')).toBeNull();
    expect(findMissingWhere("UPDATE t SET note = 'where'")).not.toBeNull();
    expect(findMissingWhere('DELETE FROM t -- where id = 1')).not.toBeNull();
    expect(findMissingWhere('SELECT * FROM t')).toBeNull();
  });
});

describe('helpers', () => {
  it('blanks comments, strings and dollar quotes without moving text', () => {
    const sql = "SELECT 'a;b' /* x */, $$ drop $$ -- y\nFROM t";
    const blanked = blankCommentsAndStrings(sql);
    expect(blanked).toHaveLength(sql.length);
    expect(blanked).not.toMatch(/drop|a;b|x|y/);
    expect(blanked).toMatch(/FROM t$/);
  });

  it('spots schema changes', () => {
    expect(isSchemaChange('DROP TABLE x')).toBe(true);
    expect(isSchemaChange('truncate t')).toBe(true);
    expect(isSchemaChange('SELECT 1')).toBe(false);
  });
});
