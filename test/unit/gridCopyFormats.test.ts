import { describe, expect, it } from 'vitest';
import {
  COPY_FORMATS,
  formatCopy,
  quoteIdentifier,
  sqlLiteral,
  toColumnNames,
  toCsv,
  toInList,
  toInsert,
  toJson,
  toMarkdown,
  toTsv,
} from '../../webview-ui/grid/copyFormats';
import type { CellBlock } from '../../webview-ui/grid/selection';

const block: CellBlock = {
  columns: ['id', 'name', 'active'],
  rows: [
    [1, 'Ann', true],
    [2, null, false],
  ],
};

describe('TSV', () => {
  it('copies without a header by default, NULL as empty', () => {
    expect(toTsv(block, false)).toBe('1\tAnn\ttrue\n2\t\tfalse');
  });

  it('adds a header row', () => {
    expect(toTsv(block, true)).toBe('id\tname\tactive\n1\tAnn\ttrue\n2\t\tfalse');
  });

  it('quotes values containing tabs, newlines or quotes, like spreadsheets do', () => {
    const tricky: CellBlock = { columns: ['a'], rows: [['x\ty'], ['line1\nline2'], ['say "hi"'], ['plain']] };
    expect(toTsv(tricky, false)).toBe('"x\ty"\n"line1\nline2"\n"say ""hi"""\nplain');
  });

  it('can show NULL as text', () => {
    expect(toTsv({ columns: ['a'], rows: [[null]] }, false, 'NULL')).toBe('NULL');
  });
});

describe('CSV', () => {
  it('follows RFC 4180 quoting with CRLF line ends', () => {
    const tricky: CellBlock = { columns: ['a,b', 'c'], rows: [['1,5', 'he said "no"'], ['multi\nline', null]] };
    expect(toCsv(tricky, true)).toBe('"a,b",c\r\n"1,5","he said ""no"""\r\n"multi\nline",');
  });

  it('leaves simple values unquoted', () => {
    expect(toCsv(block, false)).toBe('1,Ann,true\r\n2,,false');
  });
});

describe('Markdown', () => {
  it('builds a table, escaping pipes and line breaks, right-aligning numeric columns', () => {
    const md = toMarkdown({ columns: ['n', 'text|x'], rows: [[1, 'a|b'], [22, 'one\ntwo'], [null, null]] });
    expect(md).toBe(
      ['| n | text\\|x |', '| ---: | --- |', '| 1 | a\\|b |', '| 22 | one<br>two |', '| NULL | NULL |'].join('\n'),
    );
  });

  it('escapes backslashes before pipes', () => {
    expect(toMarkdown({ columns: ['a'], rows: [['c:\\dir|x']] })).toContain('| c:\\\\dir\\|x |');
  });
});

describe('JSON', () => {
  it('builds an array of objects keyed by column, keeping types', () => {
    expect(JSON.parse(toJson(block))).toEqual([
      { id: 1, name: 'Ann', active: true },
      { id: 2, name: null, active: false },
    ]);
  });

  it('keeps duplicate column names apart', () => {
    expect(JSON.parse(toJson({ columns: ['id', 'id', 'id'], rows: [[1, 2, 3]] }))).toEqual([{ id: 1, id_2: 2, id_3: 3 }]);
  });

  it('keeps JSON text as a string', () => {
    expect(JSON.parse(toJson({ columns: ['doc'], rows: [['{"a":1}']] }))).toEqual([{ doc: '{"a":1}' }]);
  });
});

describe('SQL literals and identifiers', () => {
  it('quotes identifiers per dialect', () => {
    expect(quoteIdentifier('my "col"', 'postgres')).toBe('"my ""col"""');
    expect(quoteIdentifier('my "col"', 'sqlite')).toBe('"my ""col"""');
    expect(quoteIdentifier('we`ird', 'mysql')).toBe('`we``ird`');
  });

  it('writes literals', () => {
    expect(sqlLiteral(null, 'postgres')).toBe('NULL');
    expect(sqlLiteral(42, 'postgres')).toBe('42');
    expect(sqlLiteral(-1.5, 'postgres')).toBe('-1.5');
    expect(sqlLiteral(true, 'postgres')).toBe('TRUE');
    expect(sqlLiteral(false, 'mysql')).toBe('FALSE');
    expect(sqlLiteral("O'Brien", 'postgres')).toBe("'O''Brien'");
    expect(sqlLiteral('12345678901234567890', 'postgres')).toBe("'12345678901234567890'");
    expect(sqlLiteral(Number.NaN, 'postgres')).toBe("'NaN'");
  });

  it('escapes backslashes for MySQL only', () => {
    expect(sqlLiteral('a\\b', 'mysql')).toBe("'a\\\\b'");
    expect(sqlLiteral('a\\b', 'postgres')).toBe("'a\\b'");
  });
});

describe('INSERT', () => {
  it('writes one statement per row with a placeholder table', () => {
    expect(toInsert(block, {})).toBe(
      [
        'INSERT INTO table_name ("id", "name", "active") VALUES (1, \'Ann\', TRUE);',
        'INSERT INTO table_name ("id", "name", "active") VALUES (2, NULL, FALSE);',
      ].join('\n'),
    );
  });

  it('uses the qualified table name and MySQL quoting', () => {
    const sql = toInsert({ columns: ['a'], rows: [['x']] }, { dialect: 'mysql', table: { schema: 'shop', name: 'orders' } });
    expect(sql).toBe("INSERT INTO `shop`.`orders` (`a`) VALUES ('x');");
  });

  it('leaves out SQLite main schema', () => {
    const sql = toInsert({ columns: ['a'], rows: [[1]] }, { dialect: 'sqlite', table: { schema: 'main', name: 't' } });
    expect(sql).toBe('INSERT INTO "t" ("a") VALUES (1);');
  });
});

describe('IN list', () => {
  it('deduplicates values, skips NULLs and keeps types', () => {
    const values: CellBlock = { columns: ['a', 'b'], rows: [[1, 'x'], [2, "it's"], [1, null], ['x', 2]] };
    expect(toInList(values, 'postgres')).toBe("(1, 'x', 2, 'it''s')");
  });

  it('is empty when every value is NULL', () => {
    expect(toInList({ columns: ['a'], rows: [[null]] }, 'postgres')).toBe('');
  });
});

describe('column names', () => {
  it('lists plain or quoted names', () => {
    expect(toColumnNames(block, false, 'postgres')).toBe('id, name, active');
    expect(toColumnNames({ columns: ['a b'], rows: [] }, true, 'mysql')).toBe('`a b`');
  });
});

describe('formatCopy', () => {
  it('dispatches every listed format', () => {
    for (const { format } of COPY_FORMATS) {
      expect(typeof formatCopy(format, block, {})).toBe('string');
    }
    expect(formatCopy('tsv', block, {})).toBe(toTsv(block, false));
    expect(formatCopy('csv-headers', block, {})).toBe(toCsv(block, true));
    expect(formatCopy('sql-in', block, { dialect: 'mysql' })).toBe(toInList(block, 'mysql'));
  });
});
