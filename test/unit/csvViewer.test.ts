import { describe, expect, it, vi } from 'vitest';
import { guessColumnTypes } from '../../src/features/csvViewer/columnTypes';
import { CsvParser } from '../../src/features/csvViewer/csvParser';
import { CsvDocument, CsvFormatError, MAX_COLUMNS } from '../../src/features/csvViewer/document';
import { readText } from '../../src/features/csvViewer/encoding';
import { searchRows, sortRows } from '../../src/features/csvViewer/rowOrder';
import type { CsvOptions } from '../../src/shared/csvViewerProtocol';
import { parseDelimited } from '../../src/features/import/parse';

const never = () => false;
const DEFAULTS: CsvOptions = { hasHeader: true, delimiter: 'auto' };

async function open(content: string | Buffer, options: Partial<CsvOptions> = {}, pieceBytes?: number): Promise<CsvDocument> {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  const document = await CsvDocument.open(readText(bytes), { ...DEFAULTS, ...options }, { cancelled: never, pieceBytes });
  if (!document) throw new Error('cancelled');
  return document;
}
const rowsOf = (d: CsvDocument): string[][] => Array.from({ length: d.rowCount }, (_, i) => d.cells(i));

describe('reading records', () => {
  it('reads quoted commas, quotes and line breaks', async () => {
    const d = await open('id,note\n1,"a, b"\n2,"say ""hi"""\n3,"two\nlines"\n4,\n');
    expect(d.columns).toEqual(['id', 'note']);
    expect(rowsOf(d)).toEqual([['1', 'a, b'], ['2', 'say "hi"'], ['3', 'two\nlines'], ['4', '']]);
    expect(d.badQuotesRow).toBeNull();
  });

  it('accepts every line end, empty lines and a missing last line end', async () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const d = await open(['a,b', '1,2', '', '3,4'].join(eol));
      expect(rowsOf(d), JSON.stringify(eol)).toEqual([['1', '2'], ['3', '4']]);
    }
  });

  it('reads files that mix line ends', async () => {
    const d = await open('a,b\r\n1,"x"\n2,y\r\n\r\n3,"z"\r\n');
    expect([d.columns, rowsOf(d)]).toEqual([['a', 'b'], [['1', 'x'], ['2', 'y'], ['3', 'z']]]);
  });

  it('keeps quotes inside a cell', async () => {
    const d = await open('a,b\n5" pipe,6"\n');
    expect([rowsOf(d), d.badQuotesRow]).toEqual([[['5" pipe', '6"']], null]);
  });

  it('shows a row as it is in the file when text follows a closing quote, and reads on after it', async () => {
    const d = await open(`a,b\n1,"ok, then"\n${'"Heroes" (1977),x\n'.repeat(3)}2,"fine, too"\n`);
    expect(rowsOf(d)).toEqual([['1', 'ok, then'], ...Array(3).fill(['"Heroes" (1977)', 'x']), ['2', 'fine, too']]);
    expect(d.badQuotesRow).toBe(2);
  });

  it('gives the same rows as the importer, however the file is sliced', async () => {
    const cells = ['plain', '', '"q,1"', '"a ""b"" c"', '"l1\nl2"', '"é漢字"', 'mid"dle', '""', '"\r\n"'];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      const text = ['h1,h2,h3', ...Array.from({ length: 12 }, () => [`r${random(99)}`, cells[random(cells.length)], cells[random(cells.length)]].join(','))].join('\n');
      const expected = parseDelimited(text, ',', true);
      for (const slice of [1, 7, 64, undefined]) {
        const d = await open(text, { delimiter: ',' }, slice);
        expect(rowsOf(d)).toEqual(expected.rows);
        expect(d.columns).toEqual(expected.columns);
      }
    }
  });

  it('recovers from a quote that is never closed', async () => {
    const d = await open('a,b\n1,ok\n2,"oops\n3,"fine, really"\n4,"again\n5,end\n');
    expect(rowsOf(d)).toEqual([['1', 'ok'], ['2', '"oops'], ['3', 'fine, really'], ['4', '"again'], ['5', 'end']]);
    expect(d.badQuotesRow).toBe(2);
    const single = await open('a,b\n1,"oops\n2,x\n');
    expect(rowsOf(single)).toEqual([['1', '"oops'], ['2', 'x']]);
    expect(single.badQuotesRow).toBe(1);
  });

  it('does not read the rest of the file again for every wrong quote', async () => {
    const rows = vi.spyOn(CsvParser.prototype, 'rows');
    try {
      for (const line of ['"open\n', '"x"y\n', '"é\n', '"x"y\n"fine\nrow"\n']) {
        rows.mockClear();
        const text = `a\n"x"\n${line.repeat(5001)}`;
        expect((await open(text)).badQuotesRow).toBe(2);
        // Counted instead of timed, so that a slow machine makes no difference. Looking for the end of the first
        // quote takes a few passes; reading on from every quote would take thousands.
        const read = rows.mock.calls.reduce((sum, [piece]) => sum + piece.length, 0);
        expect(read / text.length, JSON.stringify(line)).toBeLessThan(10);
      }
    } finally {
      rows.mockRestore();
    }
  });

  it('names missing and repeated columns, and shows cells beyond the header', async () => {
    const d = await open('id,,id\n1,2,3,4\n5\n');
    expect(d.columns).toEqual(['id', 'Column 2', 'id_2', 'Column 4']);
    expect(rowsOf(d)).toEqual([['1', '2', '3', '4'], ['5']]);
  });

  it('reads files without a header, and empty ones', async () => {
    const d = await open('1,2\n3,4', { hasHeader: false });
    expect([d.columns, d.rowCount]).toEqual([['Column 1', 'Column 2'], 2]);
    for (const content of ['', '\n\n', '﻿']) {
      const empty = await open(content);
      expect([empty.columns, empty.rowCount]).toEqual([[], 0]);
    }
    expect((await open('only,header')).rowCount).toBe(0);
  });

  it('limits the columns shown', async () => {
    const d = await open(`${Array.from({ length: MAX_COLUMNS + 5 }, (_, i) => `c${i}`).join(',')}\n`);
    expect([d.columns.length, d.totalColumns]).toEqual([MAX_COLUMNS, MAX_COLUMNS + 5]);
  });

  it('stops when cancelled', async () => {
    const text = readText(Buffer.from('a,b\n1,2\n'.repeat(50)));
    expect(await CsvDocument.open(text, DEFAULTS, { cancelled: () => true, pieceBytes: 16 })).toBeNull();
  });
});

describe('separators', () => {
  it('are detected', async () => {
    for (const delimiter of [',', ';', '\t', '|']) {
      const d = await open(`a${delimiter}b\n1${delimiter}2\n3${delimiter}4\n`);
      expect([d.delimiter, d.columns]).toEqual([delimiter, ['a', 'b']]);
    }
    expect((await open('one\ntwo\n')).columns).toEqual(['one']);
    // Decimal commas, and a separator that also occurs in the text.
    expect((await open('name;price\nTea;1,50\nMilk;0,99\n')).delimiter).toBe(';');
    expect((await open('id,tags\n1,a|b\n2,"x;y"\n3,c\n')).delimiter).toBe(',');
    expect((await open(`id,text\n${'1,"long, text"\n'.repeat(20_000)}`)).delimiter).toBe(',');
  });

  it('can be chosen', async () => {
    expect((await open('a;b,c\n1;2,3\n', { delimiter: ';' })).cells(0)).toEqual(['1', '2,3']);
  });
});

describe('encodings', () => {
  const content = 'név,ár\n“Ünő”,5 €\n';
  it('reads UTF-8, with or without a mark', async () => {
    for (const mark of ['', '﻿']) {
      const d = await open(mark + content);
      expect([d.encoding, d.columns, d.cells(0)]).toEqual(['UTF-8', ['név', 'ár'], ['“Ünő”', '5 €']]);
    }
  });

  it('reads UTF-16 with a mark', async () => {
    const little = Buffer.from(`﻿${content}`, 'utf16le');
    for (const bytes of [little, Buffer.from(little).swap16()]) {
      const d = await open(bytes);
      expect([d.encoding, d.columns, d.cells(0)]).toEqual(['UTF-16', ['név', 'ár'], ['“Ünő”', '5 €']]);
    }
  });

  it('reads the Windows encoding of older Excel files', async () => {
    const bytes = Buffer.from([...Buffer.from('name,price\nCaf'), 0xe9, 0x2c, 0x35, 0x80, 0x0a]);
    const d = await open(bytes);
    expect([d.encoding, d.cells(0)]).toEqual(['Windows-1252', ['Café', '5€']]);
  });

  it('refuses files that are not text', async () => {
    await expect(open(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1]))).rejects.toBeInstanceOf(CsvFormatError);
  });
});

describe('column types', () => {
  it('are guessed from the values, ignoring empty cells', () => {
    const rows = [
      ['1', '1.5', 'TRUE', '2026-01-02', '2026-01-02 10:00', 'x', '', '007', '1'],
      ['-20', '3', 'false', '', '2026-01-02T10:00:00.5Z', '1', '', '12', 'b'],
    ];
    expect(guessColumnTypes(rows, 9)).toEqual(['integer', 'decimal', 'boolean', 'date', 'datetime', undefined, undefined, undefined, undefined]);
  });
});

describe('search', () => {
  it('finds text in any cell, ignoring case, but not across cells', async () => {
    const d = await open('a,b\nAnn,x\nbob,ANNA\nc,d\n"say ""hi""",e\n');
    const find = async (text: string) => Array.from((await searchRows(d, text, never)) ?? [-1]);
    expect(await find('ann')).toEqual([0, 1]);
    expect(await find('c,d')).toEqual([]);
    expect(await find('"HI"')).toEqual([3]);
    expect(await find('')).toEqual([-1]);
  });

  it('can be cancelled', async () => {
    const d = await open(`a\n${'some text\n'.repeat(400_000)}`);
    expect(await searchRows(d, 'zzz', () => true)).toBeUndefined();
  });
});

describe('sorting', () => {
  const sorted = async (d: CsvDocument, column: number, descending: boolean, rows: Uint32Array | null = null) =>
    Array.from((await sortRows(d, rows, column, descending, never)) ?? []).map((row) => d.cells(row)[column] ?? '');

  it('compares numbers by value, with empty cells last', async () => {
    const d = await open('n,x\n10,\n9,\n-1.5,\n,\n100,\n');
    expect(await sorted(d, 0, false)).toEqual(['-1.5', '9', '10', '100', '']);
    expect(await sorted(d, 0, true)).toEqual(['100', '10', '9', '-1.5', '']);
  });

  it('compares text without case and accents', async () => {
    const d = await open('t\nzebra\nÉcole\napple\nBanana\n');
    expect(await sorted(d, 0, false)).toEqual(['apple', 'Banana', 'École', 'zebra']);
  });

  it('keeps the order of equal rows, and sorts only the rows given', async () => {
    const d = await open('k,v\nb,1\na,2\nb,3\na,4\n');
    expect(Array.from((await sortRows(d, null, 0, false, never)) ?? [])).toEqual([1, 3, 0, 2]);
    expect(Array.from((await sortRows(d, null, 0, true, never)) ?? [])).toEqual([0, 2, 1, 3]);
    expect(Array.from((await sortRows(d, Uint32Array.of(0, 3), 0, false, never)) ?? [])).toEqual([3, 0]);
  });
});
