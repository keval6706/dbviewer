import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { fileOutput } from '../../src/export/fileOutput';
import { formatFromPath, textWriter, xlsxWriter, type FileWriter, type TextOutput } from '../../src/export/streamWriters';
import type { CellValue } from '../../src/shared/types';

function memory(): TextOutput & { text: () => string; closed: () => boolean } {
  const chunks: string[] = [];
  let closed = false;
  return {
    write: (chunk) => void chunks.push(chunk),
    close: async () => {
      closed = true;
    },
    text: () => chunks.join(''),
    closed: () => closed,
  };
}

async function writeAll(writer: FileWriter, columns: string[], rows: CellValue[][]): Promise<void> {
  await writer.columns(columns);
  for (const row of rows) await writer.row(row);
  await writer.finish();
}

const columns = ['id', 'note', 'id'];
const rows: CellValue[][] = [
  [1, 'a,b', null],
  [2, '=cmd()', true],
  [3, 'tab\there', 'say "hi"'],
];

describe('text writers', () => {
  it('writes CSV like the Export menu', async () => {
    const out = memory();
    await writeAll(textWriter('csv', out), columns, rows);
    expect(out.text()).toBe('id,note,id\r\n1,"a,b",\r\n2,\'=cmd(),true\r\n3,tab\there,"say ""hi"""\r\n');
    expect(out.closed()).toBe(true);
  });

  it('writes TSV, quoting fields with tabs', async () => {
    const out = memory();
    await writeAll(textWriter('tsv', out), columns, rows);
    expect(out.text().split('\r\n')[3]).toBe('3\t"tab\there"\t"say ""hi"""');
  });

  it('writes a JSON array with unique keys', async () => {
    const out = memory();
    await writeAll(textWriter('json', out), columns, rows);
    expect(JSON.parse(out.text())).toEqual([
      { id: 1, note: 'a,b', id_2: null },
      { id: 2, note: '=cmd()', id_2: true },
      { id: 3, note: 'tab\there', id_2: 'say "hi"' },
    ]);
  });

  it('writes valid JSON for no rows and for no columns', async () => {
    const empty = memory();
    await writeAll(textWriter('json', empty), ['a'], []);
    expect(JSON.parse(empty.text())).toEqual([]);
    const none = memory();
    await textWriter('json', none).finish();
    expect(JSON.parse(none.text())).toEqual([]);
  });

  it('writes JSON Lines', async () => {
    const out = memory();
    await writeAll(textWriter('jsonl', out), ['a'], [[1], ['x']]);
    expect(out.text()).toBe('{"a":1}\n{"a":"x"}\n');
  });

  it('passes the output’s back-pressure on', async () => {
    let release: () => void = () => undefined;
    const out: TextOutput = { write: () => new Promise<void>((resolve) => (release = resolve)), close: async () => undefined };
    const pending = textWriter('csv', out).row([1]);
    expect(pending).toBeInstanceOf(Promise);
    release();
    await pending;
  });
});

describe('fileOutput', () => {
  it('writes the file and reports errors on close', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-out-'));
    const path = join(dir, 'a.csv');
    await writeAll(textWriter('csv', fileOutput(path)), ['a'], [[1], [2]]);
    expect(readFileSync(path, 'utf8')).toBe('a\r\n1\r\n2\r\n');
    const broken = fileOutput(join(dir, 'missing', 'b.csv'));
    await expect(broken.close()).rejects.toThrow();
  });
});

describe('xlsxWriter', () => {
  it('streams rows into a workbook with a bold header', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-xlsx-'));
    const path = join(dir, 'out.xlsx');
    const many = Array.from({ length: 1500 }, (_, i): CellValue[] => [i, `n${i}`]);
    await writeAll(await xlsxWriter(path, 'My/Sheet'), ['id', 'name'], many);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path);
    const sheet = workbook.worksheets[0];
    expect(sheet.name).toBe('My_Sheet');
    expect(sheet.getRow(1).values).toEqual([undefined, 'id', 'name']);
    expect(sheet.getRow(1).font?.bold).toBe(true);
    expect(sheet.rowCount).toBe(1501);
    expect(sheet.getRow(1501).values).toEqual([undefined, 1499, 'n1499']);
  });
});

describe('formatFromPath', () => {
  it('reads the extension', () => {
    expect(formatFromPath('/a/b.TSV')).toBe('tsv');
    expect(formatFromPath('x.ndjson')).toBe('jsonl');
    expect(formatFromPath('x.jsonl')).toBe('jsonl');
    expect(formatFromPath('x.txt')).toBeUndefined();
  });
});
