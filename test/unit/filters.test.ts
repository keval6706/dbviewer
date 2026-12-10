import { describe, expect, it } from 'vitest';
import { buildCount, buildSelectPage } from '../../src/sql/dialect';
import { buildFilterWhere, validateTableQuery } from '../../src/sql/filters';
import type { ColumnInfo } from '../../src/shared/types';

const col = (name: string, dataType = 'text'): ColumnInfo => ({ name, dataType, nullable: true, isPrimaryKey: false, defaultValue: null });
const columns = [col('id', 'integer'), col('email'), col('photo', 'bytea')];
const none = { filters: [], search: '', where: '' };

describe('buildFilterWhere', () => {
  it('builds parameterized conditions per operator', () => {
    const built = buildFilterWhere('postgres', columns, {
      ...none,
      filters: [
        { column: 'id', op: 'gte', value: '10' },
        { column: 'email', op: 'contains', value: '50%_off!' },
        { column: 'email', op: 'notNull', value: '' },
        { column: 'id', op: 'in', value: '1, 2,3' },
      ],
    });
    expect(built.text).toBe(
      `"id" >= $1 AND CAST("email" AS TEXT) ILIKE $2 ESCAPE '!' AND "email" IS NOT NULL AND "id" IN ($3, $4, $5)`,
    );
    expect(built.params).toEqual(['10', '%50!%!_off!!%', '1', '2', '3']);
  });

  it('includes NULL values for "not equal" and "does not contain"', () => {
    const pg = buildFilterWhere('postgres', columns, {
      ...none,
      filters: [
        { column: 'email', op: 'neq', value: 'a' },
        { column: 'email', op: 'notContains', value: 'b' },
        { column: 'id', op: 'lt', value: '3' },
      ],
    });
    expect(pg.text).toBe(
      `("email" <> $1 OR "email" IS NULL) AND (CAST("email" AS TEXT) NOT ILIKE $2 ESCAPE '!' OR "email" IS NULL) AND "id" < $3`,
    );
    expect(pg.params).toEqual(['a', '%b%', '3']);
    const my = buildFilterWhere('mysql', columns, { ...none, filters: [{ column: 'email', op: 'notContains', value: 'x' }] });
    expect(my.text).toBe("(LOWER(CAST(`email` AS CHAR)) NOT LIKE LOWER(?) ESCAPE '!' OR `email` IS NULL)");
  });

  it('allows PostgreSQL jsonb ? operators but rejects placeholders per dialect', () => {
    for (const where of ["data ? 'k'", "data ?| array['a','b']", "data ?& array['a']"]) {
      expect(buildFilterWhere('postgres', columns, { ...none, where }).text).toBe(`(\n${where}\n)`);
    }
    expect(() => buildFilterWhere('postgres', columns, { ...none, where: 'id = $2' })).toThrow(/placeholders/);
    expect(buildFilterWhere('postgres', columns, { ...none, where: "email = '$1'" }).text).toContain("'$1'");
    expect(() => buildFilterWhere('sqlite', columns, { ...none, where: 'id = ?' })).toThrow(/placeholders/);
    expect(buildFilterWhere('sqlite', columns, { ...none, where: "email = '?'" }).text).toContain("'?'");
    expect(() => buildFilterWhere('mysql', columns, { ...none, where: 'id = ?' })).toThrow(/placeholders/);
  });

  it('searches every non-binary column, case-insensitively, per dialect', () => {
    const my = buildFilterWhere('mysql', columns, { ...none, search: 'Ann' });
    expect(my.text).toBe("(LOWER(CAST(`id` AS CHAR)) LIKE LOWER(?) ESCAPE '!' OR LOWER(CAST(`email` AS CHAR)) LIKE LOWER(?) ESCAPE '!')");
    expect(my.params).toEqual(['%Ann%', '%Ann%']);
    expect(buildFilterWhere('sqlite', columns, { ...none, search: 'x' }).text).toContain('CAST("email" AS TEXT)');
  });

  it('wraps the raw WHERE on its own lines and rejects statement breaks and placeholders', () => {
    expect(buildFilterWhere('postgres', columns, { ...none, where: "email like '%a' -- note" }).text).toBe("(\nemail like '%a' -- note\n)");
    expect(() => buildFilterWhere('postgres', columns, { ...none, where: 'id = 1; drop table t' })).toThrow(/semicolon/);
    expect(buildFilterWhere('postgres', columns, { ...none, where: "email = 'a;b'" }).text).toContain("'a;b'");
    expect(() => buildFilterWhere('postgres', columns, { ...none, where: 'id = $1' })).toThrow(/placeholders/);
    expect(() => buildFilterWhere('mysql', columns, { ...none, where: "email = '?'" })).toThrow(/placeholders/);
  });

  it('is empty when nothing filters, and plugs into page and count queries', () => {
    expect(buildFilterWhere('postgres', columns, none)).toEqual({ text: '', params: [] });
    const where = buildFilterWhere('postgres', columns, { ...none, filters: [{ column: 'id', op: 'eq', value: '7' }] });
    const t = { schema: 'public', name: 'users' };
    expect(buildSelectPage('postgres', t, { limit: 10, offset: 0, where: where.text })).toBe('SELECT * FROM "public"."users" WHERE "id" = $1 LIMIT 10 OFFSET 0');
    expect(buildCount('postgres', t, where.text)).toBe('SELECT COUNT(*) FROM "public"."users" WHERE "id" = $1');
  });
});

describe('validateTableQuery', () => {
  it('accepts known columns and operators only', () => {
    expect(validateTableQuery({ filters: [{ column: 'id', op: 'eq', value: '1' }], search: 's' }, columns)).toEqual({
      filters: [{ column: 'id', op: 'eq', value: '1' }],
      search: 's',
      where: '',
    });
    expect(() => validateTableQuery({ filters: [{ column: 'nope', op: 'eq', value: '' }] }, columns)).toThrow(/Unknown column/);
    expect(() => validateTableQuery({ filters: [{ column: 'id', op: 'drop', value: '' }] }, columns)).toThrow(/operator/);
    expect(validateTableQuery(undefined, columns)).toEqual(none);
  });
});
