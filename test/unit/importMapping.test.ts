import { describe, expect, it } from 'vitest';
import { batchRanges, buildBatch, buildDeleteAll, buildInsert, rowsPerStatement } from '../../src/features/import/batching';
import { autoMatch, convertValue, insertColumns, rowParams, validateMapping, validateOptions, validateParseOptions } from '../../src/features/import/mapping';
import { DEFAULT_IMPORT_OPTIONS } from '../../src/shared/importProtocol';
import type { ColumnInfo } from '../../src/shared/types';

const col = (name: string, dataType = 'text', nullable = true): ColumnInfo => ({ name, dataType, nullable, isPrimaryKey: false, defaultValue: null });
const columns = [col('id', 'integer', false), col('first_name'), col('Active', 'boolean'), col('note')];

describe('autoMatch', () => {
  it('matches by name ignoring case, then ignoring separators, and skips the rest', () => {
    expect(autoMatch(['ID', 'First Name', 'active', 'other'], columns)).toEqual([
      { kind: 'file', index: 0 },
      { kind: 'file', index: 1 },
      { kind: 'file', index: 2 },
      { kind: 'skip' },
    ]);
  });

  it('uses each file column once and prefers exact matches', () => {
    expect(autoMatch(['firstname', 'first_name'], [col('first_name'), col('FirstName')])).toEqual([
      { kind: 'file', index: 1 },
      { kind: 'file', index: 0 },
    ]);
  });
});

describe('validateMapping', () => {
  it('accepts a well-formed mapping', () => {
    const m = [{ kind: 'file', index: 1 }, { kind: 'skip' }, { kind: 'null' }, { kind: 'constant', value: 'x' }];
    expect(validateMapping(m, columns, 2)).toEqual(m);
  });

  it('rejects bad shapes, indexes and all-skip mappings', () => {
    expect(() => validateMapping([{ kind: 'skip' }], columns, 2)).toThrow(/does not match/);
    expect(() => validateMapping('x', columns, 2)).toThrow(/does not match/);
    expect(() => validateMapping([{ kind: 'file', index: 5 }, { kind: 'skip' }, { kind: 'skip' }, { kind: 'skip' }], columns, 2)).toThrow(/does not exist/);
    expect(() => validateMapping([{ kind: 'file', index: 1.5 }, { kind: 'skip' }, { kind: 'skip' }, { kind: 'skip' }], columns, 2)).toThrow(/does not exist/);
    expect(() => validateMapping([{ kind: 'constant' }, { kind: 'skip' }, { kind: 'skip' }, { kind: 'skip' }], columns, 2)).toThrow(/constant/);
    expect(() => validateMapping([{ kind: 'sql', value: '1' }, { kind: 'skip' }, { kind: 'skip' }, { kind: 'skip' }], columns, 2)).toThrow(/not valid/);
    expect(() => validateMapping(columns.map(() => ({ kind: 'skip' })), columns, 2)).toThrow(/at least one/);
  });
});

describe('validateOptions', () => {
  it('accepts the defaults and rejects out-of-range values', () => {
    expect(validateOptions(DEFAULT_IMPORT_OPTIONS)).toEqual(DEFAULT_IMPORT_OPTIONS);
    expect(() => validateOptions({ ...DEFAULT_IMPORT_OPTIONS, batchSize: 0 })).toThrow(/Batch size/);
    expect(() => validateOptions({ ...DEFAULT_IMPORT_OPTIONS, batchSize: 1e9 })).toThrow(/Batch size/);
    expect(() => validateOptions({ ...DEFAULT_IMPORT_OPTIONS, mode: 'drop' })).toThrow(/mode/);
    expect(() => validateOptions({ ...DEFAULT_IMPORT_OPTIONS, onError: 'x' })).toThrow(/error/);
    expect(() => validateOptions({ ...DEFAULT_IMPORT_OPTIONS, emptyAsNull: 'yes' })).toThrow(/not valid/);
    expect(() => validateOptions(null)).toThrow();
  });

  it('checks parse options', () => {
    expect(validateParseOptions({ hasHeader: true, delimiter: ';', sheet: '' })).toEqual({ hasHeader: true, delimiter: ';', sheet: '' });
    expect(() => validateParseOptions({ hasHeader: true, delimiter: 'x', sheet: '' })).toThrow();
  });
});

describe('row conversion', () => {
  it('converts booleans and empty text', () => {
    const bool = col('b', 'tinyint(1)');
    expect(convertValue(bool, 'Yes', true)).toBe(true);
    expect(convertValue(bool, '0', true)).toBe(false);
    expect(convertValue(bool, 'maybe', true)).toBe('maybe');
    expect(convertValue(col('t'), '', true)).toBeNull();
    expect(convertValue(col('t'), '', false)).toBe('');
    expect(convertValue(col('t'), null, false)).toBeNull();
  });

  it('builds parameters in insert-column order', () => {
    const mapping = [{ kind: 'file', index: 1 }, { kind: 'constant', value: '' }, { kind: 'file', index: 0 }, { kind: 'skip' }] as const;
    expect(insertColumns(mapping, columns).map((c) => c.name)).toEqual(['id', 'first_name', 'Active']);
    expect(rowParams(['true', '7'], mapping, columns, true)).toEqual(['7', '', true]);
    expect(rowParams(['', ''], [{ kind: 'null' }, { kind: 'file', index: 0 }, { kind: 'skip' }, { kind: 'skip' }], columns, true)).toEqual([null, null]);
  });
});

describe('batching', () => {
  it('limits rows per statement by parameter count', () => {
    expect(rowsPerStatement('postgres', 10, 500)).toBe(500);
    expect(rowsPerStatement('postgres', 1000, 500)).toBe(65);
    expect(rowsPerStatement('sqlite', 10, 500)).toBe(99);
    expect(rowsPerStatement('mysql', 100000, 500)).toBe(1);
  });

  it('builds quoted multi-row inserts with dialect placeholders', () => {
    const table = { schema: 'public', name: 'my "t"' };
    expect(buildInsert('postgres', table, ['a', 'b c'], [[1, 'x'], [null, true]])).toEqual({
      sql: 'INSERT INTO "public"."my ""t""" ("a", "b c") VALUES ($1, $2), ($3, $4)',
      params: [1, 'x', null, true],
    });
    expect(buildInsert('mysql', { schema: 'db', name: 't' }, ['a'], [['1'], ['2']]).sql).toBe('INSERT INTO `db`.`t` (`a`) VALUES (?), (?)');
    expect(() => buildInsert('mysql', table, [], [[]])).toThrow();
    expect(() => buildInsert('mysql', table, ['a'], [])).toThrow();
    expect(() => buildInsert('mysql', table, ['a'], [[1, 2]])).toThrow(/width/);
  });

  it('splits a batch across statements and builds deletes', () => {
    const rows = Array.from({ length: 250 }, (_, i) => Array.from({ length: 10 }, () => i));
    const statements = buildBatch('sqlite', { schema: 'main', name: 't' }, Array.from({ length: 10 }, (_, i) => `c${i}`), rows);
    expect(statements.map((s) => s.params.length)).toEqual([990, 990, 520]);
    expect(buildDeleteAll('postgres', { schema: 'public', name: 't' })).toBe('TRUNCATE TABLE "public"."t"');
    expect(buildDeleteAll('mysql', { schema: 'd', name: 't' })).toBe('DELETE FROM `d`.`t`');
    expect(batchRanges(5, 2)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 5 }]);
    expect(batchRanges(0, 2)).toEqual([]);
  });
});
