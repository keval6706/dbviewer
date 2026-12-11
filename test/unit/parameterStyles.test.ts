import { describe, expect, it } from 'vitest';
import {
  bindAllParameters,
  bindParameters,
  findParameters,
  parameterLabel,
  parameterNames,
  parameterSpecs,
} from '../../src/features/parameters/namedParameters';
import { mysqlLiteral } from '../../src/features/parameters/mysqlLiteral';
import type { Dialect } from '../../src/shared/types';

const names = (sql: string, dialect: Dialect) => findParameters(sql, dialect).map((p) => p.name);

describe('$n parameters (PostgreSQL)', () => {
  it('finds $1, $2 … and shares a number across occurrences', () => {
    expect(names('SELECT * FROM t WHERE a = $1 AND b = $2 OR c = $1', 'postgres')).toEqual(['$1', '$2', '$1']);
    expect(parameterNames(['SELECT $2, $1', 'SELECT $1, :x'], 'postgres')).toEqual(['$2', '$1', 'x']);
  });

  it('ignores strings, comments, quoted identifiers, dollar quotes and identifiers containing $', () => {
    const sql = "SELECT '$1', \"$1\", a$1, $$ $1 $$, $q$ $2 $q$ -- $3\n/* $4 */, $5";
    expect(names(sql, 'postgres')).toEqual(['$5']);
  });

  it('is PostgreSQL only', () => {
    expect(names('SELECT $1', 'mysql')).toEqual([]);
    expect(names('SELECT $1', 'sqlite')).toEqual([]);
  });

  it('leaves function bodies and PREPARE alone, where $n means an argument', () => {
    expect(names('CREATE FUNCTION f(int) RETURNS int LANGUAGE sql RETURN $1 + 1', 'postgres')).toEqual([]);
    expect(names('create or replace procedure p(int) language sql begin atomic insert into t values ($1); end', 'postgres')).toEqual([]);
    expect(names('PREPARE q AS SELECT $1', 'postgres')).toEqual([]);
  });

  it('renumbers placeholders when binding, mixed with :name', () => {
    expect(bindParameters('SELECT $2, $1, :x, $1::int', 'postgres', { $1: 'a', $2: 'b', x: 'c' })).toEqual({
      sql: 'SELECT $1, $2, $3, $4::int',
      params: ['b', 'a', 'c', 'a'],
    });
  });

  it('does not treat jsonb ? operators as parameters', () => {
    const sql = "SELECT data ? 'k', data ?| array['a'], data ?& array['b'] FROM t WHERE id = $1";
    expect(names(sql, 'postgres')).toEqual(['$1']);
    expect(bindParameters(sql, 'postgres', { $1: '7' })).toEqual({ sql, params: ['7'] });
  });
});

describe('? parameters (MySQL and SQLite)', () => {
  it('numbers each ? in order, across statements', () => {
    for (const dialect of ['mysql', 'sqlite'] as const) {
      expect(parameterNames(['SELECT ?, ?', 'DELETE FROM t WHERE id = ?'], dialect)).toEqual(['?1', '?2', '?3']);
    }
  });

  it('ignores ? in strings, comments and quoted identifiers', () => {
    expect(names("SELECT '?', \"?\", `?` -- ?\n, ? /* ? */ # ?\n, ?", 'mysql')).toEqual(['?1', '?2']);
    expect(names("SELECT '?', \"?\" -- ?\n, ? /* ? */", 'sqlite')).toEqual(['?1']);
  });

  it('is not a parameter on PostgreSQL', () => {
    expect(names('SELECT ? FROM t', 'postgres')).toEqual([]);
  });

  it('understands SQLite ?NNN, with a bare ? taking the next number', () => {
    expect(names('SELECT ?2, ?, ?2', 'sqlite')).toEqual(['?2', '?3', '?2']);
  });

  it('binds positional values across statements', () => {
    const bound = bindAllParameters(['SELECT ?, :a', 'SELECT ?'], 'sqlite', { '?1': 'x', a: 'y', '?2': 'z' });
    expect(bound).toEqual([
      { sql: 'SELECT ?, ?', params: ['x', 'y'] },
      { sql: 'SELECT ?', params: ['z'] },
    ]);
  });

  it('inlines MySQL values when a ? also appears in a string or comment, so the driver does not take it', () => {
    expect(bindParameters("SELECT 'why?' AS q, :a AS a -- ok?", 'mysql', { a: "it's" })).toEqual({
      sql: "SELECT 'why?' AS q, 'it\\'s' AS a -- ok?",
      params: [],
    });
    expect(bindParameters("SELECT ?, '?'", 'mysql', { '?1': null })).toEqual({ sql: "SELECT NULL, '?'", params: [] });
  });

  it('keeps driver placeholders for MySQL when no stray ? is present', () => {
    expect(bindParameters('SELECT ?, :a', 'mysql', { '?1': '1', a: '2' })).toEqual({ sql: 'SELECT ?, ?', params: ['1', '2'] });
  });
});

describe('parameterSpecs', () => {
  it('labels each parameter with its own syntax and a type hint when one is written', () => {
    expect(parameterSpecs(['SELECT $1::int, CAST($2 AS varchar(10)), :name, $1'], 'postgres')).toEqual([
      { name: '$1', label: '$1', typeHint: 'int' },
      { name: '$2', label: '$2', typeHint: 'varchar(10)' },
      { name: 'name', label: ':name', typeHint: undefined },
    ]);
    expect(parameterSpecs(['SELECT CAST(? AS UNSIGNED), ?'], 'mysql')).toEqual([
      { name: '?1', label: '?1', typeHint: 'UNSIGNED' },
      { name: '?2', label: '?2', typeHint: undefined },
    ]);
  });

  it('formats labels', () => {
    expect(parameterLabel('id')).toBe(':id');
    expect(parameterLabel('$3')).toBe('$3');
    expect(parameterLabel('?2')).toBe('?2');
  });
});

describe('mysqlLiteral', () => {
  it('escapes like the MySQL driver', () => {
    expect(mysqlLiteral(null)).toBe('NULL');
    expect(mysqlLiteral(12.5)).toBe('12.5');
    expect(mysqlLiteral(true)).toBe('true');
    expect(mysqlLiteral('a\'b"c\\d\n\r\t\0\x1a\b')).toBe("'a\\'b\\\"c\\\\d\\n\\r\\t\\0\\Z\\b'");
  });

  it('refuses numbers that are not finite', () => {
    expect(() => mysqlLiteral(Number.NaN)).toThrow();
  });
});
