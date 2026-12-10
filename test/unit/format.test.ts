import { describe, expect, it } from 'vitest';
import { toCsv, toJson } from '../../src/export/format';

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
