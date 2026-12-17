import { describe, expect, it } from 'vitest';
import type { Dialect } from '../../src/shared/types';
import { splitStatements } from '../../src/sql/splitStatements';
import { blankCommentsAndStrings, isReadOnlyStatement } from '../../src/sql/statementSafety';

const texts = (sql: string, syntax: Dialect | boolean) => splitStatements(sql, syntax).map((s) => s.text);
const NESTED = 'SELECT 1; /* a /* b */ ; DELETE FROM t WHERE id > 0; */';
const ESCAPE_STRING = "SELECT E'a\\'; DELETE FROM t WHERE id > 0; --';";
const MYSQL_DOUBLE_QUOTED = 'SELECT "a\\"; DELETE FROM t WHERE id > 0; --";';

describe('nested block comments', () => {
  it.each(['postgres', 'duckdb'] as const)('%s nests them, so the DELETE stays commented out', (dialect) => {
    expect(texts(NESTED, dialect)).toEqual(['SELECT 1']);
    const blanked = blankCommentsAndStrings(NESTED, dialect);
    expect(blanked).toHaveLength(NESTED.length);
    expect(blanked.trim()).toBe('SELECT 1;');
    expect(isReadOnlyStatement(NESTED, dialect)).toBe(true);
  });

  it.each(['mysql', 'sqlite', true, false] as const)('%s ends the comment at the first */', (syntax) => {
    expect(texts(NESTED, syntax)).toEqual(['SELECT 1', 'DELETE FROM t WHERE id > 0', '*/']);
    expect(blankCommentsAndStrings(NESTED, syntax)).toContain('DELETE FROM t WHERE id > 0');
    expect(isReadOnlyStatement(NESTED, syntax)).toBe(false);
  });

  it('treats an unclosed nested comment as running to the end', () => {
    expect(texts('SELECT 1; /* /* */ DELETE FROM t', 'postgres')).toEqual(['SELECT 1']);
  });
});

describe('PostgreSQL E strings', () => {
  it.each(['postgres', 'duckdb'] as const)('%s honours backslash escapes in E strings', (dialect) => {
    expect(texts(ESCAPE_STRING, dialect)).toEqual(["SELECT E'a\\'; DELETE FROM t WHERE id > 0; --'"]);
    expect(blankCommentsAndStrings(ESCAPE_STRING, dialect)).toBe(`SELECT E${' '.repeat(ESCAPE_STRING.length - 9)};`);
    expect(isReadOnlyStatement(ESCAPE_STRING, dialect)).toBe(true);
  });

  it('accepts a lower-case e prefix', () => {
    expect(texts("SELECT e'a\\'; DELETE FROM t; --'", 'postgres')).toHaveLength(1);
  });

  it('does not read an E that ends a longer word as a prefix of a longer word as a prefix', () => {
    expect(texts("SELECT somee'a\\'; DELETE FROM t; --'", 'postgres')).toEqual(["SELECT somee'a\\'", 'DELETE FROM t']);
  });

  it('leaves plain and U& strings without backslash escapes', () => {
    expect(texts("SELECT 'a\\'; SELECT 2", 'postgres')).toEqual(["SELECT 'a\\'", 'SELECT 2']);
    expect(texts("SELECT U&'a\\'; SELECT 2", 'postgres')).toEqual(["SELECT U&'a\\'", 'SELECT 2']);
  });

  it.each(['sqlite', false] as const)('%s has no E strings', (syntax) => {
    expect(texts(ESCAPE_STRING, syntax)).toEqual(["SELECT E'a\\'", 'DELETE FROM t WHERE id > 0']);
    expect(blankCommentsAndStrings(ESCAPE_STRING, syntax)).toContain('DELETE FROM t WHERE id > 0');
    expect(isReadOnlyStatement(ESCAPE_STRING, syntax)).toBe(false);
  });
});

describe('MySQL double-quoted strings', () => {
  it.each(['mysql', true] as const)('%s honours backslash escapes in them', (syntax) => {
    expect(texts(MYSQL_DOUBLE_QUOTED, syntax)).toEqual(['SELECT "a\\"; DELETE FROM t WHERE id > 0; --"']);
    expect(blankCommentsAndStrings(MYSQL_DOUBLE_QUOTED, syntax)).toBe(`SELECT ${' '.repeat(MYSQL_DOUBLE_QUOTED.length - 8)};`);
    expect(isReadOnlyStatement(MYSQL_DOUBLE_QUOTED, syntax)).toBe(true);
  });

  it('keeps backticks free of backslash escapes in MySQL', () => {
    expect(texts('SELECT `a\\`; SELECT 2', 'mysql')).toEqual(['SELECT `a\\`', 'SELECT 2']);
  });

  it.each(['postgres', 'sqlite'] as const)('%s reads "…" as an identifier without escapes', (dialect) => {
    expect(texts(MYSQL_DOUBLE_QUOTED, dialect)).toEqual(['SELECT "a\\"', 'DELETE FROM t WHERE id > 0']);
    expect(isReadOnlyStatement(MYSQL_DOUBLE_QUOTED, dialect)).toBe(false);
  });
});
