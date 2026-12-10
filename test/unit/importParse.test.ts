import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parseDelimited, parseJsonRecords, tableFromRows, uniqueColumnNames } from '../../src/features/import/parse';
import { excelCellText, excelDateText, loadWorkbook, readSheet, sheetNames } from '../../src/features/import/xlsxReader';

describe('uniqueColumnNames', () => {
  it('names blanks and suffixes duplicates ignoring case', () => {
    expect(uniqueColumnNames(['id', '', 'Name', 'name', ' '])).toEqual(['id', 'Column 2', 'Name', 'name_2', 'Column 5']);
  });
});

describe('tableFromRows', () => {
  it('pads short rows and names extra columns', () => {
    const t = tableFromRows([['a', 'b'], ['1'], ['1', '2', '3']], true);
    expect(t.columns).toEqual(['a', 'b', 'Column 3']);
    expect(t.rows).toEqual([['1', null, null], ['1', '2', '3']]);
  });

  it('without a header every row is data', () => {
    const t = tableFromRows([['a', 'b']], false);
    expect(t.columns).toEqual(['Column 1', 'Column 2']);
    expect(t.rows).toEqual([['a', 'b']]);
  });
});

describe('parseDelimited', () => {
  it('detects the delimiter, handles quotes, BOM and blank lines', () => {
    const t = parseDelimited('﻿id;name;note\r\n1;"Lee; Ann";"say ""hi"""\r\n\r\n2;Bob;\r\n', 'auto', true);
    expect(t.columns).toEqual(['id', 'name', 'note']);
    expect(t.rows).toEqual([['1', 'Lee; Ann', 'say "hi"'], ['2', 'Bob', '']]);
  });

  it('parses tab-separated text and honours an explicit delimiter', () => {
    expect(parseDelimited('a\tb\n1\t2\n', '\t', true).rows).toEqual([['1', '2']]);
    expect(parseDelimited('a,b|c\n1,2|3\n', '|', true).columns).toEqual(['a,b', 'c']);
  });

  it('keeps multi-line quoted fields', () => {
    expect(parseDelimited('a,b\n"line1\nline2",x\n', 'auto', true).rows).toEqual([['line1\nline2', 'x']]);
  });

  it('reports an unclosed quote with its row', () => {
    expect(() => parseDelimited('a,b\n1,"oops\n', ',', true)).toThrow(/not valid CSV near row/);
  });
});

describe('parseJsonRecords', () => {
  it('reads an array of objects with keys in first-seen order', () => {
    const t = parseJsonRecords('[{"id":1,"name":"Ann","tags":["x"]},{"id":2,"extra":true,"name":null}]');
    expect(t.columns).toEqual(['id', 'name', 'tags', 'extra']);
    expect(t.rows).toEqual([['1', 'Ann', '["x"]', null], ['2', null, null, 'true']]);
  });

  it('reads NDJSON and reports bad lines', () => {
    expect(parseJsonRecords('{"a":1}\n\n{"a":"x"}\n').rows).toEqual([['1'], ['x']]);
    expect(() => parseJsonRecords('{"a":1}\n{oops}\n')).toThrow(/Line 2 is not valid JSON/);
  });

  it('rejects non-objects and broken JSON', () => {
    expect(() => parseJsonRecords('[1,2]')).toThrow(/Item 1 is not a JSON object/);
    expect(() => parseJsonRecords('[{"a":1}')).toThrow(/not valid JSON/);
    expect(parseJsonRecords('  ')).toEqual({ columns: [], rows: [] });
  });
});

describe('xlsx reading', () => {
  it('formats cell values as text', () => {
    expect(excelDateText(new Date(Date.UTC(2026, 0, 2)))).toBe('2026-01-02');
    expect(excelDateText(new Date(Date.UTC(2026, 0, 2, 13, 4, 5, 60)))).toBe('2026-01-02 13:04:05.060');
    expect(excelCellText({ richText: [{ text: 'a' }, { text: 'b' }] })).toBe('ab');
    expect(excelCellText({ formula: 'A1+1', result: 3 } as ExcelJS.CellFormulaValue)).toBe('3');
    expect(excelCellText({ text: 'site', hyperlink: 'http://x' })).toBe('site');
    expect(excelCellText(null)).toBeNull();
    expect(excelCellText(1.5)).toBe('1.5');
    expect(excelCellText(false)).toBe('false');
  });

  it('reads the chosen sheet of a workbook', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Empty');
    const sheet = wb.addWorksheet('People');
    sheet.addRow(['id', 'name', 'born']);
    sheet.addRow([1, 'Ann', new Date(Date.UTC(1990, 4, 6))]);
    sheet.addRow([]);
    sheet.addRow([2, null, null]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const loaded = await loadWorkbook(bytes);
    expect(sheetNames(loaded)).toEqual(['Empty', 'People']);
    const t = readSheet(loaded, 'People', true);
    expect(t.columns).toEqual(['id', 'name', 'born']);
    expect(t.rows).toEqual([['1', 'Ann', '1990-05-06'], ['2', null, null]]);
    expect(readSheet(loaded, '', true).rows).toEqual([]);
    expect(() => readSheet(loaded, 'Nope', true)).toThrow(/no sheet named/);
    await expect(loadWorkbook(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a readable .xlsx/);
  });
});
