import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { toCsv, toJson, toXlsx, xlsxCellValue, xlsxColumnWidths } from '../../src/export/format';

describe('toCsv', () => {
  it('quotes fields that need it and leaves NULL empty', () => {
    const csv = toCsv({ columns: ['a', 'b'], rows: [['x,y', null], ['say "hi"', 3], ['line\nbreak', true]] });
    expect(csv).toBe('a,b\r\n"x,y",\r\n"say ""hi""",3\r\n"line\nbreak",true\r\n');
  });

  it('neutralises spreadsheet formulas in text cells but not numbers', () => {
    const csv = toCsv({ columns: ['f'], rows: [['=SUM(A1)'], [-5], ['-5.25'], ['-9007199254740993'], ['-1+cmd']] });
    expect(csv).toBe("f\r\n'=SUM(A1)\r\n-5\r\n-5.25\r\n-9007199254740993\r\n'-1+cmd\r\n");
  });

  it('guards header names too', () => {
    expect(toCsv({ columns: ['=HYPERLINK("x")'], rows: [] })).toBe(`"'=HYPERLINK(""x"")"\r\n`);
  });
});

describe('toJson', () => {
  it('produces objects keyed by column, renaming duplicates', () => {
    const json = JSON.parse(toJson({ columns: ['id', 'id', 'name'], rows: [[1, 2, null]] }));
    expect(json).toEqual([{ id: 1, id_2: 2, name: null }]);
  });
});

describe('xlsxCellValue', () => {
  it('turns plain numbers into numbers and keeps everything else as text', () => {
    expect(xlsxCellValue(5)).toBe(5);
    expect(xlsxCellValue('-5.25')).toBe(-5.25);
    expect(xlsxCellValue('12345678901234')).toBe(12345678901234);
    expect(xlsxCellValue('9007199254740993')).toBe('9007199254740993');
    expect(xlsxCellValue('0.1234567890123456789')).toBe('0.1234567890123456789');
    expect(xlsxCellValue('00123')).toBe('00123');
    expect(xlsxCellValue('1e5')).toBe('1e5');
    expect(xlsxCellValue('2026-01-02')).toBe('2026-01-02');
    expect(xlsxCellValue('=SUM(A1)')).toBe('=SUM(A1)');
    expect(xlsxCellValue(null)).toBeNull();
    expect(xlsxCellValue(true)).toBe(true);
  });
});

describe('xlsxColumnWidths', () => {
  it('fits the longest value within limits', () => {
    expect(xlsxColumnWidths({ columns: ['id', 'name'], rows: [[1, 'x'.repeat(100)]] })).toEqual([8, 60]);
    expect(xlsxColumnWidths({ columns: ['description'], rows: [['abc']] })).toEqual([13]);
  });
});

describe('toXlsx', () => {
  it('writes a workbook with a bold frozen header, typed cells and no formulas', async () => {
    const result = {
      columns: ['id', 'name', 'when', 'note', 'flag'],
      rows: [
        [1, 'Ann', '2026-01-02 10:00:00', '=HYPERLINK("http://x")', true],
        ['9007199254740993', null, '2026-01-03', '+1', false],
        ['-2.5', '@cmd', null, '-x', null],
      ],
    };
    const file = join(mkdtempSync(join(tmpdir(), 'ds-xlsx-')), 'out.xlsx');
    writeFileSync(file, await toXlsx(result, 'People'));

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet('People');
    expect(sheet).toBeDefined();
    const ws = sheet!;
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(ws.getRow(1).values).toEqual([undefined, 'id', 'name', 'when', 'note', 'flag']);
    expect(ws.getCell('A2').value).toBe(1);
    expect(ws.getCell('A3').value).toBe('9007199254740993');
    expect(ws.getCell('A4').value).toBe(-2.5);
    expect(ws.getCell('C2').value).toBe('2026-01-02 10:00:00');
    expect(ws.getCell('B3').value).toBeNull();
    expect(ws.getCell('E2').value).toBe(true);
    for (const address of ['D2', 'D3', 'D4', 'B4']) {
      const cell = ws.getCell(address);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.formula).toBeUndefined();
    }
    expect(ws.getCell('D2').value).toBe('=HYPERLINK("http://x")');
    expect(ws.getColumn(4).width).toBeGreaterThan(20);
  });
});
