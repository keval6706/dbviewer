import { describe, expect, it } from 'vitest';
import { buildNullKeyCount, buildPageQuery, keyExpression, type PageQuerySpec } from '../../src/features/compare/keyset';
import { sqlLiteral } from '../../src/features/compare/literal';
import { buildPlan, defaultCompareColumns, defaultKeyColumns, matchColumn } from '../../src/features/compare/plan';
import type { ColumnInfo } from '../../src/shared/types';
import { splitStatements } from '../../src/sql/splitStatements';

const col = (name: string, dataType: string, isPrimaryKey = false, nullable = !isPrimaryKey): ColumnInfo => ({
  name,
  dataType,
  nullable,
  isPrimaryKey,
  defaultValue: null,
});

describe('keyset page queries', () => {
  const spec: PageQuerySpec = {
    dialect: 'postgres',
    table: { schema: 'public', name: 'orders' },
    keys: [
      { name: 'region', kind: 'text' },
      { name: 'id', kind: 'numeric' },
    ],
    values: ['total'],
  };

  it('reads the first page in key order', () => {
    expect(buildPageQuery(spec, null, 5000)).toEqual({
      sql:
        'SELECT "region", "id", "total" FROM "public"."orders" WHERE "region" IS NOT NULL AND "id" IS NOT NULL ' +
        'ORDER BY CAST("region" AS text) COLLATE "C" ASC, "id" ASC LIMIT 5000',
      params: [],
    });
  });

  it('continues strictly after the last key', () => {
    const page = buildPageQuery(spec, ['eu', 7], 10);
    expect(page.sql).toContain(
      'AND ((CAST("region" AS text) COLLATE "C" > $1) OR (CAST("region" AS text) COLLATE "C" = $2 AND "id" > $3))',
    );
    expect(page.params).toEqual(['eu', 'eu', 7]);
  });

  it('uses each dialect\'s binary ordering and placeholders', () => {
    expect(keyExpression('mysql', { name: 'code', kind: 'text' })).toBe('CAST(`code` AS BINARY)');
    expect(keyExpression('sqlite', { name: 'code', kind: 'text' })).toBe('CAST("code" AS TEXT) COLLATE BINARY');
    expect(keyExpression('mysql', { name: 'id', kind: 'numeric' })).toBe('`id`');
    const mysql = buildPageQuery({ ...spec, dialect: 'mysql', table: { schema: 'db', name: 'o' } }, ['eu', 7], 10);
    expect(mysql.sql).toContain('(CAST(`region` AS BINARY) = ? AND `id` > ?)');
    expect(mysql.sql.startsWith('SELECT `region`, `id`, `total` FROM `db`.`o`')).toBe(true);
  });

  it('rejects bad positions and sizes', () => {
    expect(() => buildPageQuery(spec, ['eu'], 10)).toThrow();
    expect(() => buildPageQuery(spec, ['eu', null], 10)).toThrow();
    expect(() => buildPageQuery(spec, null, 0)).toThrow();
    expect(() => buildPageQuery({ ...spec, keys: [] }, null, 10)).toThrow();
  });

  it('counts NULL keys', () => {
    expect(buildNullKeyCount('sqlite', { schema: 'main', name: 't' }, ['a', 'b'])).toBe('SELECT COUNT(*) FROM "t" WHERE "a" IS NULL OR "b" IS NULL');
  });
});

describe('sqlLiteral', () => {
  it('renders NULL, booleans and numbers', () => {
    expect(sqlLiteral('postgres', null, 'text')).toBe('NULL');
    expect(sqlLiteral('postgres', true, 'boolean')).toBe('TRUE');
    expect(sqlLiteral('sqlite', false, 'boolean')).toBe('0');
    expect(sqlLiteral('mysql', 12.5, 'numeric')).toBe('12.5');
    expect(sqlLiteral('postgres', '123456789012345678901', 'numeric')).toBe('123456789012345678901');
    expect(sqlLiteral('postgres', 'NaN', 'numeric')).toBe("'NaN'");
    expect(sqlLiteral('postgres', '5', 'text')).toBe("'5'");
    expect(sqlLiteral('postgres', 5, 'text')).toBe("'5'");
  });

  it('never lets a value escape its quotes', () => {
    expect(sqlLiteral('postgres', "it's; DROP TABLE x; --", 'text')).toBe("'it''s; DROP TABLE x; --'");
    expect(sqlLiteral('postgres', '1; DROP TABLE x', 'numeric')).toBe("'1; DROP TABLE x'");
    expect(sqlLiteral('mysql', "a\\'; DROP TABLE x; --", 'text')).toBe("CONCAT('a', CHAR(92 USING utf8mb4), '''; DROP TABLE x; --')");
    expect(sqlLiteral('mysql', 'a\0b', 'text')).toBe("CONCAT('a', CHAR(0 USING utf8mb4), 'b')");
    expect(sqlLiteral('postgres', 'back\\slash', 'text')).toBe("'back\\slash'");
  });

  it('keeps every literal a single statement for the splitter', () => {
    const nasty = ["'; SELECT 1; --", 'a\\', '\\\'', '$$;$$', '/*;*/', '"x;"'];
    for (const dialect of ['postgres', 'mysql', 'sqlite'] as const) {
      for (const value of nasty) {
        const sql = `SELECT ${sqlLiteral(dialect, value, 'text')}; SELECT 2`;
        expect(splitStatements(sql, dialect === 'mysql')).toHaveLength(2);
      }
    }
  });

  it('refuses NUL where the database cannot store it', () => {
    expect(() => sqlLiteral('postgres', 'a\0b', 'text')).toThrow(/NUL/);
  });
});

describe('compare plan', () => {
  const source = [col('id', 'integer', true), col('Name', 'text'), col('price', 'numeric'), col('photo', 'bytea'), col('only_src', 'text')];
  const target = [col('ID', 'int', true), col('name', 'varchar(20)'), col('price', 'decimal(10,2)'), col('photo', 'blob')];

  it('matches columns exactly, then ignoring case', () => {
    expect(matchColumn(target, 'id')?.name).toBe('ID');
    expect(matchColumn([col('a', 'int'), col('A', 'int')], 'A')?.name).toBe('A');
    expect(matchColumn([col('a', 'int'), col('A', 'int')], 'x')).toBeUndefined();
  });

  it('defaults to the source primary key and the common comparable columns', () => {
    expect(defaultKeyColumns(source, target)).toEqual(['id']);
    expect(defaultCompareColumns(source, target, ['id'])).toEqual(['Name', 'price']);
    expect(defaultKeyColumns([col('a', 'int', true)], [col('b', 'int')])).toEqual([]);
  });

  it('builds kinds and target names', () => {
    const plan = buildPlan(source, target, { keyColumns: ['id'], columns: ['id', 'Name', 'price', 'price'] });
    expect(plan.keys).toEqual([{ source: 'id', target: 'ID', kind: 'numeric', nullable: false }]);
    expect(plan.values).toEqual([
      { source: 'Name', target: 'name', kind: 'text', targetKind: 'text' },
      { source: 'price', target: 'price', kind: 'numeric', targetKind: 'numeric' },
    ]);
  });

  it('explains unusable choices', () => {
    expect(() => buildPlan(source, target, { keyColumns: [], columns: [] })).toThrow(/at least one key/);
    expect(() => buildPlan(source, target, { keyColumns: ['only_src'], columns: [] })).toThrow(/does not exist in the target/);
    expect(() => buildPlan(source, target, { keyColumns: ['id'], columns: ['photo'] })).toThrow(/binary/);
    expect(() => buildPlan(source, target, { keyColumns: ['nope'], columns: [] })).toThrow(/does not exist in the source/);
    expect(() => buildPlan([col('k', 'int', true)], [col('k', 'text', true)], { keyColumns: ['k'], columns: [] })).toThrow(/number on one side/);
  });
});
