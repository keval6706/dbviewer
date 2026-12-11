import { describe, expect, it } from 'vitest';
import { insideStringOrComment, tokenize } from '../../src/completion/sqlLexer';

const texts = (sql: string, dialect: 'postgres' | 'mysql' | 'sqlite' = 'postgres'): string[] => tokenize(sql, dialect).map((t) => t.text);

describe('tokenize', () => {
  it('splits words, punctuation and numbers with offsets', () => {
    const tokens = tokenize('select a.b, 12 from t', 'postgres');
    expect(tokens.map((t) => [t.kind, t.text, t.start, t.end])).toEqual([
      ['word', 'select', 0, 6],
      ['word', 'a', 7, 8],
      ['punct', '.', 8, 9],
      ['word', 'b', 9, 10],
      ['punct', ',', 10, 11],
      ['number', '12', 12, 14],
      ['word', 'from', 15, 19],
      ['word', 't', 20, 21],
    ]);
  });

  it('skips line, block and (MySQL) hash comments', () => {
    expect(texts('select -- from x\n a /* from y */ from t')).toEqual(['select', 'a', 'from', 't']);
    expect(texts('select a # from x\nfrom t', 'mysql')).toEqual(['select', 'a', 'from', 't']);
    expect(texts('select /* a /* nested */ still */ b', 'postgres')).toEqual(['select', 'b']);
  });

  it('reads strings as single tokens, including escapes and dollar quotes', () => {
    expect(tokenize("select 'it''s from x' from t", 'postgres').map((t) => t.kind)).toEqual(['word', 'string', 'word', 'word']);
    expect(texts("select 'a\\' from x' from t", 'mysql')).toEqual(['select', "'a\\' from x'", 'from', 't']);
    expect(texts('select $$ from x $$, $tag$ y $tag$ from t')).toEqual(['select', '$$ from x $$', ',', '$tag$ y $tag$', 'from', 't']);
  });

  it('reads quoted identifiers per dialect and unquotes their value', () => {
    const pg = tokenize('select "My ""Col""" from t', 'postgres');
    expect(pg[1]).toMatchObject({ kind: 'quoted', value: 'My "Col"' });
    const my = tokenize('select `a``b`, "str" from t', 'mysql');
    expect(my[1]).toMatchObject({ kind: 'quoted', value: 'a`b' });
    expect(my[3]).toMatchObject({ kind: 'string' });
    const lite = tokenize('select [x y], `z` from t', 'sqlite');
    expect(lite[1]).toMatchObject({ kind: 'quoted', value: 'x y' });
    expect(lite[3]).toMatchObject({ kind: 'quoted', value: 'z' });
  });

  it('keeps going to the end on unterminated strings and comments', () => {
    expect(tokenize("select 'abc", 'postgres').map((t) => t.kind)).toEqual(['word', 'string']);
    expect(texts('select /* open')).toEqual(['select']);
  });

  it('reads parameters as one token', () => {
    expect(texts('select $1, :name, ? from t')).toEqual(['select', '$1', ',', ':name', ',', '?', 'from', 't']);
  });
});

describe('insideStringOrComment', () => {
  it('detects the caret inside strings and comments', () => {
    expect(insideStringOrComment("select 'abc", 9, 'postgres')).toBe(true);
    expect(insideStringOrComment('select -- note', 14, 'postgres')).toBe(true);
    expect(insideStringOrComment('select /* x */ a', 9, 'postgres')).toBe(true);
    expect(insideStringOrComment('select a', 8, 'postgres')).toBe(false);
    expect(insideStringOrComment("select 'a' ", 11, 'postgres')).toBe(false);
  });
});
