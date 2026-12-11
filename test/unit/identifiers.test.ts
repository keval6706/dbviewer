import { describe, expect, it } from 'vitest';
import { qualifiedNameIfNeeded, quoteIdentIfNeeded } from '../../src/sql/identifiers';

describe('quoteIdentIfNeeded', () => {
  it('leaves plain lower-case names bare', () => {
    expect(quoteIdentIfNeeded('postgres', 'people')).toBe('people');
    expect(quoteIdentIfNeeded('sqlite', 'order_items')).toBe('order_items');
    expect(quoteIdentIfNeeded('mysql', 'users_2024')).toBe('users_2024');
  });

  it('quotes upper-case names in PostgreSQL only, where they would fold to lower case', () => {
    expect(quoteIdentIfNeeded('postgres', 'People')).toBe('"People"');
    expect(quoteIdentIfNeeded('mysql', 'People')).toBe('People');
    expect(quoteIdentIfNeeded('sqlite', 'People')).toBe('People');
  });

  it('quotes reserved words, spaces, leading digits and punctuation', () => {
    expect(quoteIdentIfNeeded('postgres', 'order')).toBe('"order"');
    expect(quoteIdentIfNeeded('mysql', 'Select')).toBe('`Select`');
    expect(quoteIdentIfNeeded('sqlite', 'my table')).toBe('"my table"');
    expect(quoteIdentIfNeeded('postgres', '1st')).toBe('"1st"');
    expect(quoteIdentIfNeeded('mysql', 'a-b')).toBe('`a-b`');
  });

  it('escapes embedded quote characters', () => {
    expect(quoteIdentIfNeeded('postgres', 'say "hi"')).toBe('"say ""hi"""');
    expect(quoteIdentIfNeeded('mysql', 'tick`s')).toBe('`tick``s`');
  });

  it('rejects empty names', () => {
    expect(() => quoteIdentIfNeeded('postgres', '')).toThrow();
  });
});

describe('qualifiedNameIfNeeded', () => {
  it('joins schema and name, quoting each part only when needed', () => {
    expect(qualifiedNameIfNeeded('postgres', 'public', 'People')).toBe('public."People"');
    expect(qualifiedNameIfNeeded('mysql', 'shop', 'order')).toBe('shop.`order`');
  });

  it("omits SQLite's main schema and a missing schema", () => {
    expect(qualifiedNameIfNeeded('sqlite', 'main', 'people')).toBe('people');
    expect(qualifiedNameIfNeeded('sqlite', 'other', 'people')).toBe('other.people');
    expect(qualifiedNameIfNeeded('postgres', undefined, 'people')).toBe('people');
  });
});
