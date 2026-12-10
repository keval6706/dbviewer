import { describe, expect, it } from 'vitest';
import {
  buildInsert,
  fieldType,
  matchingFields,
  quoteIdentifier,
  rowToJson,
  sqlLiteral,
  transposePage,
} from '../../webview-ui/features/inspector/format';
import { isTypingTarget, rowKeyAction } from '../../webview-ui/features/inspector/keys';
import type { ColumnInfo } from '../../src/shared/types';

const col = (name: string, dataType: string): ColumnInfo => ({ name, dataType, nullable: true, isPrimaryKey: false, defaultValue: null });

describe('quoteIdentifier', () => {
  it('quotes per dialect and doubles embedded quotes', () => {
    expect(quoteIdentifier('postgres', 'a"b')).toBe('"a""b"');
    expect(quoteIdentifier('sqlite', 'order')).toBe('"order"');
    expect(quoteIdentifier('mysql', 'a`b')).toBe('`a``b`');
  });
});

describe('sqlLiteral', () => {
  it('renders NULL, numbers and booleans', () => {
    expect(sqlLiteral('postgres', null)).toBe('NULL');
    expect(sqlLiteral('mysql', 42)).toBe('42');
    expect(sqlLiteral('postgres', true)).toBe('TRUE');
    expect(sqlLiteral('sqlite', false)).toBe('0');
    expect(sqlLiteral('sqlite', Number.NaN)).toBe('NULL');
  });

  it('escapes quotes, and backslashes on MySQL only', () => {
    expect(sqlLiteral('postgres', "it's \\n")).toBe("'it''s \\n'");
    expect(sqlLiteral('mysql', "it's \\n")).toBe("'it''s \\\\n'");
    expect(sqlLiteral('sqlite', "o'k")).toBe("'o''k'");
  });
});

describe('buildInsert', () => {
  it('builds a qualified INSERT with every column', () => {
    expect(buildInsert('postgres', { schema: 'public', name: 'users' }, ['id', 'name'], [1, "Ann's"])).toBe(
      `INSERT INTO "public"."users" ("id", "name") VALUES (1, 'Ann''s');`,
    );
  });

  it('omits SQLite main schema and uses backticks on MySQL', () => {
    expect(buildInsert('sqlite', { schema: 'main', name: 't' }, ['a'], [null])).toBe('INSERT INTO "t" ("a") VALUES (NULL);');
    expect(buildInsert('mysql', { schema: 'db', name: 't' }, ['a', 'b'], [true, 'x'])).toBe("INSERT INTO `db`.`t` (`a`, `b`) VALUES (TRUE, 'x');");
  });

  it('skips columns without a value and throws for none', () => {
    expect(buildInsert('postgres', { schema: 's', name: 't' }, ['a', 'b'], [1])).toBe('INSERT INTO "s"."t" ("a") VALUES (1);');
    expect(() => buildInsert('postgres', { schema: 's', name: 't' }, [], [])).toThrow();
  });
});

describe('rowToJson', () => {
  it('nests JSON columns and keeps other text as text', () => {
    const text = rowToJson(['id', 'meta', 'note'], [1, '{"a":1}', '{"b":2}'], [col('id', 'int'), col('meta', 'jsonb'), col('note', 'text')]);
    expect(JSON.parse(text)).toEqual({ id: 1, meta: { a: 1 }, note: '{"b":2}' });
  });

  it('keeps invalid JSON in JSON columns as text', () => {
    expect(JSON.parse(rowToJson(['j'], ['nope'], [col('j', 'json')]))).toEqual({ j: 'nope' });
  });
});

describe('fieldType', () => {
  it('prefers the column type, then infers from the value', () => {
    expect(fieldType(1, col('x', 'bigint'))).toBe('bigint');
    expect(fieldType(1)).toBe('number');
    expect(fieldType(null)).toBe('null');
    expect(fieldType(true)).toBe('boolean');
    expect(fieldType('[1]')).toBe('json');
    expect(fieldType('hi')).toBe('text');
  });
});

describe('matchingFields', () => {
  it('matches field names and values case-insensitively', () => {
    expect(matchingFields(['Id', 'email', 'city'], [7, 'ANN@x.io', 'Pune'], 'ann')).toEqual([1]);
    expect(matchingFields(['Id', 'email'], [7, 'a'], 'ID')).toEqual([0]);
    expect(matchingFields(['a', 'b'], [1, 2], '  ')).toEqual([0, 1]);
  });
});

describe('transposePage', () => {
  it('turns rows into columns with field names first', () => {
    expect(transposePage(['a', 'b'], [[1, 2], [3, 4], [5, null]])).toEqual([
      ['a', 1, 3, 5],
      ['b', 2, 4, null],
    ]);
  });
});

describe('rowKeyAction', () => {
  const ev = (key: string, target: unknown = { tagName: 'DIV', closest: () => null }, mods = {}) =>
    ({ key, target: target as EventTarget, altKey: false, ctrlKey: false, metaKey: false, ...mods });

  it('maps Space/Enter to inspect and arrows to navigation', () => {
    expect(rowKeyAction(ev(' '), true)).toBe('inspect');
    expect(rowKeyAction(ev('Enter'), true)).toBe('inspect');
    expect(rowKeyAction(ev('ArrowDown'), true)).toBe('next');
    expect(rowKeyAction(ev('ArrowLeft'), false)).toBe('previous');
    expect(rowKeyAction(ev('ArrowLeft'), true)).toBeNull();
  });

  it('ignores keys typed into inputs, editors and with modifiers', () => {
    expect(rowKeyAction(ev(' ', { tagName: 'INPUT' }), true)).toBeNull();
    expect(rowKeyAction(ev('Enter', { tagName: 'DIV', closest: () => ({}) }), true)).toBeNull();
    expect(rowKeyAction(ev('Enter', undefined, { ctrlKey: true }), true)).toBeNull();
    expect(isTypingTarget(null)).toBe(false);
  });
});
