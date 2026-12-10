import { describe, expect, it } from 'vitest';
import { isComparableType } from '../../src/adapters/values';

describe('isComparableType', () => {
  it.each([
    'integer', 'bigint', 'smallint', 'int(11) unsigned', 'tinyint(1)', 'bigserial', 'numeric(10,2)', 'decimal(12,4)',
    'text', 'character varying(100)', 'character(5)', 'varchar(255)', 'char(36)', 'longtext', 'uuid', 'citext', 'boolean',
    'date', 'datetime(3)', 'timestamp without time zone', 'timestamp(3) with time zone', 'time with time zone', 'year',
    "enum('a','b')", "set('x','y')",
  ])('compares %s', (type) => {
    expect(isComparableType(type)).toBe(true);
  });

  it.each([
    'interval', 'bit(1)', 'bit varying', 'json', 'jsonb', 'integer[]', 'text[]', 'ARRAY', 'double precision', 'real', 'float',
    'point', 'lseg', 'polygon', 'bytea', 'blob', 'varbinary(16)', 'int4range', 'daterange', 'tsvector', 'money_domain', 'xml', 'inet',
  ])('skips %s', (type) => {
    expect(isComparableType(type)).toBe(false);
  });
});
