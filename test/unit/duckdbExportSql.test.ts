import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { copyToParquetSql, withoutTerminator } from '../../src/adapters/duckdb/parquetExport';
import { quotedTexts } from '../../src/adapters/duckdb/sourceFiles';
import { writeAtomically } from '../../src/export/atomicFile';
import { exportFormatFromPath, exportFormatOf, exportFormats } from '../../src/features/runToFile/formats';
import { removeFolder } from '../helpers/files';

describe('export formats', () => {
  it('offer Parquet on DuckDB connections only', () => {
    expect(exportFormats('duckdb').map((f) => f.format)).toEqual(['parquet', 'csv', 'tsv', 'json', 'jsonl', 'xlsx']);
    for (const dialect of ['postgres', 'mysql', 'sqlite'] as const) expect(exportFormats(dialect).map((f) => f.format)).not.toContain('parquet');
    expect([exportFormatFromPath('/a/B.PARQUET'), exportFormatFromPath('/a/b.csv'), exportFormatFromPath('/a/b')]).toEqual(['parquet', 'csv', undefined]);
    expect([exportFormatOf('parquet'), exportFormatOf('exe')]).toEqual(['parquet', undefined]);
  });
});

describe('COPY for a query', () => {
  it.each([
    ['select 1', 'select 1'],
    ['select 1;', 'select 1'],
    ['select 1 ; -- done', 'select 1 '],
    ['select 1 -- a; b', 'select 1 -- a; b'],
    ["select ';'", "select ';'"],
    ["select 'a;b'; /* ; */ ;", "select 'a;b'"],
    ['select 1; select 2', 'select 1; select 2'],
    ['select "x;y"', 'select "x;y"'],
  ])('drops only the closing semicolon of %s', (sql, expected) => {
    expect(withoutTerminator(sql)).toBe(expected);
  });

  it('keeps a closing comment away from the rest, and quotes the path', () => {
    expect(copyToParquetSql('select 1 -- one', "/tmp/it's.parquet")).toBe("COPY (\nselect 1 -- one\n) TO '/tmp/it''s.parquet' (FORMAT parquet, COMPRESSION zstd)");
  });
});

describe('quotedTexts', () => {
  it('finds paths in strings and quoted names, also after a stray quote in a comment', () => {
    const texts = quotedTexts(`-- it's a comment\nselect * from 'a.parquet' join "b's.csv" on true where x = 'it''s' and y = $$c.json$$`);
    for (const path of ['a.parquet', "b's.csv", "it's", 'c.json']) expect(texts).toContain(path);
    expect(quotedTexts('select 1')).toEqual([]);
  });
});

describe('writeAtomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-atomic-'));
  afterAll(() => removeFolder(dir));

  it('replaces the target when done and returns the result', async () => {
    const target = join(dir, 'out.parquet');
    writeFileSync(target, 'old');
    const rows = await writeAtomically(target, async (temporary) => {
      writeFileSync(temporary, 'new');
      expect(readFileSync(target, 'utf8')).toBe('old');
      return 3;
    });
    expect([rows, readFileSync(target, 'utf8'), readdirSync(dir)]).toEqual([3, 'new', ['out.parquet']]);
  });

  it('leaves the target alone and nothing behind when writing fails', async () => {
    const target = join(dir, 'out.parquet');
    const failing = writeAtomically(target, async (temporary) => {
      writeFileSync(temporary, 'half');
      throw new Error('disk full');
    });
    await expect(failing).rejects.toThrow('disk full');
    expect([readFileSync(target, 'utf8'), readdirSync(dir)]).toEqual(['new', ['out.parquet']]);
    mkdirSync(join(dir, 'folder'));
    await expect(writeAtomically(join(dir, 'folder'), async () => 1)).rejects.toThrow(/not a file/);
  });
});
