import { describe, expect, it } from 'vitest';
import { bindParameters, findParameters, parameterNames, parameterValue } from '../../src/features/parameters/namedParameters';

const names = (sql: string, mysql = false) => findParameters(sql, mysql ? 'mysql' : 'postgres').map((p) => p.name);

describe('findParameters', () => {
  it('finds :name parameters in order', () => {
    expect(names('SELECT * FROM t WHERE a = :a AND b IN (:b, :a)')).toEqual(['a', 'b', 'a']);
  });

  it('ignores ::type casts and := assignments', () => {
    expect(names("SELECT x::int, y::text[], '1'::jsonb FROM t WHERE z = :z")).toEqual(['z']);
    expect(names('SET @total := 1; SELECT @x:=2, :p', true)).toEqual(['p']);
  });

  it('ignores strings, comments, quoted identifiers and dollar quotes', () => {
    const sql = [
      "SELECT ':no', \"col:no\", `x:no` -- :no",
      '/* :no */ FROM t',
      'WHERE f = $$ :no $$ AND g = $tag$ :no $tag$ AND h = :yes',
    ].join('\n');
    expect(names(sql)).toEqual(['yes']);
  });

  it('ignores a colon glued to a word, such as array slices', () => {
    expect(names('SELECT arr[lo:hi], arr[1:2], arr[:n] FROM t')).toEqual(['n']);
  });

  it('allows underscores and digits after the first letter', () => {
    expect(names('SELECT :user_id2, :_x, :9no')).toEqual(['user_id2', '_x']);
  });

  it('handles MySQL backslash escapes and # comments', () => {
    expect(names("SELECT 'it\\'s :no' # :no\n, :yes", true)).toEqual(['yes']);
  });
});

describe('parameterNames', () => {
  it('lists distinct names across statements in first-seen order', () => {
    expect(parameterNames(['SELECT :b, :a', 'DELETE FROM t WHERE id = :b OR c = :c'])).toEqual(['b', 'a', 'c']);
  });

  it('is empty without parameters', () => {
    expect(parameterNames(['SELECT 1', "SELECT ':x'"])).toEqual([]);
  });
});

describe('bindParameters', () => {
  const values = { a: '1', b: 'two', c: null };

  it('numbers PostgreSQL placeholders per occurrence, so each can take its own type', () => {
    expect(bindParameters('SELECT :a, :b, :a::int', 'postgres', values)).toEqual({
      sql: 'SELECT $1, $2, $3::int',
      params: ['1', 'two', '1'],
    });
  });

  it('repeats ? values per occurrence for MySQL and SQLite', () => {
    for (const dialect of ['mysql', 'sqlite'] as const) {
      expect(bindParameters('SELECT :a, :b, :a', dialect, values)).toEqual({ sql: 'SELECT ?, ?, ?', params: ['1', 'two', '1'] });
    }
  });

  it('passes null values through', () => {
    expect(bindParameters('UPDATE t SET x = :c WHERE id = :a', 'sqlite', values)).toEqual({
      sql: 'UPDATE t SET x = ? WHERE id = ?',
      params: [null, '1'],
    });
  });

  it('leaves statements without parameters unchanged', () => {
    const sql = "SELECT ':a' -- :b";
    expect(bindParameters(sql, 'postgres', {})).toEqual({ sql, params: [] });
  });

  it('refuses a missing value instead of running a broken statement', () => {
    expect(() => bindParameters('SELECT :missing', 'postgres', values)).toThrow(':missing');
  });

  it('does not treat inherited object keys as values', () => {
    expect(() => bindParameters('SELECT :toString', 'postgres', {})).toThrow(':toString');
  });
});

describe('parameterValue', () => {
  it('maps the exact text NULL to null and keeps everything else as text', () => {
    expect(parameterValue('NULL')).toBeNull();
    expect(parameterValue('null')).toBe('null');
    expect(parameterValue('42')).toBe('42');
    expect(parameterValue(' ')).toBe(' ');
  });
});
