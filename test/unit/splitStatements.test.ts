import { describe, expect, it } from 'vitest';
import { splitStatements, statementAt } from '../../src/sql/splitStatements';

const texts = (sql: string, mysql = false) => splitStatements(sql, mysql).map((s) => s.text);

describe('splitStatements', () => {
  it('splits on top-level semicolons and trims', () => {
    expect(texts('select 1;\n  select 2 ;')).toEqual(['select 1', 'select 2']);
  });

  it('keeps a trailing statement without a semicolon', () => {
    expect(texts('select 1; select 2')).toEqual(['select 1', 'select 2']);
  });

  it('ignores semicolons in strings, identifiers and comments', () => {
    const sql = `select 'a;b', "c;d" from t -- x;y
    /* p;q */ where a = 'it''s;'; select 2`;
    expect(texts(sql)).toHaveLength(2);
  });

  it('handles Postgres dollar quoting', () => {
    const sql = `create function f() returns int as $body$ begin; return 1; end; $body$ language plpgsql; select 1`;
    expect(texts(sql)).toEqual([
      'create function f() returns int as $body$ begin; return 1; end; $body$ language plpgsql',
      'select 1',
    ]);
  });

  it('handles MySQL backslash escapes and hash comments only in MySQL mode', () => {
    const sql = "select 'a\\';b'; # c;d\nselect 2";
    expect(texts(sql, true)).toEqual(["select 'a\\';b'", '# c;d\nselect 2']);
  });

  it('drops empty and comment-only statements', () => {
    expect(texts(';;  -- only a comment\n;')).toEqual([]);
  });

  it('reports offsets that map back to the source', () => {
    const sql = '  select 1;\n\nselect 2;';
    const spans = splitStatements(sql);
    for (const span of spans) {
      expect(sql.slice(span.start, span.end)).toBe(span.text);
    }
  });
});

describe('statementAt', () => {
  it('finds the statement under the cursor or the one before', () => {
    const sql = 'select 1;\n\nselect 2;';
    const spans = splitStatements(sql);
    expect(statementAt(spans, 3)?.text).toBe('select 1');
    expect(statementAt(spans, sql.indexOf('select 2') + 2)?.text).toBe('select 2');
    expect(statementAt(spans, 10)?.text).toBe('select 1');
  });
});
