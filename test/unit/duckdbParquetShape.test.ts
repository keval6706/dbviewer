import { describe, expect, it } from 'vitest';
import { previewCell, shapeSchema, shapeStats } from '../../src/features/duckdbFiles/parquetMetadata';

/** id, tags VARCHAR[], place STRUCT(city, pos STRUCT(lat, lon)), "a, b" */
const SCHEMA = [
  ['duckdb_schema', 'REQUIRED', 4, null],
  ['id', 'REQUIRED', null, 'BIGINT'],
  ['tags', 'OPTIONAL', 1, 'VARCHAR[]'],
  ['list', 'REPEATED', 1, 'VARCHAR[]'],
  ['element', 'OPTIONAL', null, 'VARCHAR'],
  ['place', 'OPTIONAL', 2, 'STRUCT(city VARCHAR, pos STRUCT(lat DOUBLE, lon DOUBLE))'],
  ['city', 'OPTIONAL', null, 'VARCHAR'],
  ['pos', 'OPTIONAL', 2, 'STRUCT(lat DOUBLE, lon DOUBLE)'],
  ['lat', 'OPTIONAL', null, 'DOUBLE'],
  ['lon', 'OPTIONAL', null, 'DOUBLE'],
  ['a, b', 'OPTIONAL', null, 'INTEGER'],
];

describe('Parquet metadata', () => {
  it('lists top-level columns with the leaves that store them', () => {
    expect(shapeSchema(SCHEMA).map((c) => [c.name, c.type, c.nullable, c.firstLeaf, c.leaves, c.nested])).toEqual([
      ['id', 'BIGINT', false, 0, 1, false],
      ['tags', 'VARCHAR[]', true, 1, 1, true],
      ['place', 'STRUCT(city VARCHAR, pos STRUCT(lat DOUBLE, lon DOUBLE))', true, 2, 3, true],
      ['a, b', 'INTEGER', true, 5, 1, false],
    ]);
    expect(shapeSchema([])).toEqual([]);
  });

  it('adds up nested columns and leaves out null counts it cannot know', () => {
    const leaves = [[5, 60, null], [0, 10, 0], [1, 20, 3], [2, 1, 0], [3, 2, 0], [4, 4, 0]];
    expect(shapeStats(shapeSchema(SCHEMA), leaves, [['ZSTD'], ['SNAPPY']])).toEqual({
      codecs: ['ZSTD', 'SNAPPY'],
      columns: [
        { compressedBytes: 10, nullCount: 0 },
        { compressedBytes: 20, nullCount: null },
        { compressedBytes: 7, nullCount: null },
        { compressedBytes: 60, nullCount: null },
      ],
    });
    // A file without row groups has no figures at all.
    expect(shapeStats(shapeSchema(SCHEMA), [], []).columns[0]).toEqual({ compressedBytes: 0, nullCount: null });
  });

  it('cuts long preview values only', () => {
    expect([previewCell(null), previewCell(5), previewCell('short')]).toEqual([null, 5, 'short']);
    expect(previewCell('x'.repeat(5000))).toBe(`${'x'.repeat(200)}…`);
  });
});
