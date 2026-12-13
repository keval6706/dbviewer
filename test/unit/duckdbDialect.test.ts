import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createViewSql, duckDbPathLiteral, viewNameFor } from '../../src/adapters/duckdb/dataFile';
import { attachedPaths } from '../../src/adapters/duckdb/fileKeys';
import { enumLabels } from '../../src/adapters/duckdb/catalog';
import { duckDbError, isFatalError, openError } from '../../src/adapters/duckdb/errors';
import { isComparableType } from '../../src/adapters/values';
import { insideStringOrComment, tokenize } from '../../src/completion/sqlLexer';
import { validateConnection } from '../../src/connections/model';
import { formatSqlText, DEFAULT_FORMAT_SETTINGS } from '../../src/features/formatting/formatSql';
import { canDropObject, canRenameObject, offersCascade } from '../../src/features/objects/sqlObject';
import { findParameters } from '../../src/features/parameters/namedParameters';
import { parseDuckDbPlan } from '../../src/features/plan/duckdbPlan';
import { parseConnectionUrl, suggestConnectionName } from '../../src/shared/connectionUrl';
import { DIALECT_NAME, DIALECTS } from '../../src/shared/dialects';
import { dataFileFormat, duckDbFileIssue } from '../../src/shared/duckdbFiles';
import { buildEditStatement, qualifiedName, renderForPreview } from '../../src/sql/dialect';
import { buildFilterWhere } from '../../src/sql/filters';
import { qualifiedNameIfNeeded, quoteIdentIfNeeded } from '../../src/sql/identifiers';
import { splitStatements } from '../../src/sql/splitStatements';
import { connectionContextValue, schemaContextValue } from '../../src/tree/contextValues';
import { editorKind } from '../../webview-ui/columnKinds';
import { toInsert } from '../../webview-ui/grid/copyFormats';
import { evaluateWhen } from './helpers/whenClause';

describe('data file views', () => {
  it.each([
    ['/d/sales.parquet', 'sales'], ['/d/My Sales (2024).csv', 'My_Sales_2024'], ['/d/2024.csv', '_2024'], ['C:\\data\\sales.v2.parquet', 'sales_v2'],
    ['/d/---.json', 'data'], ['/d/.parquet', 'data'], ['/d/売上.parquet', '売上'], ["/d/a'b\"c.csv", 'a_b_c'],
  ])('names the view of %s %s', (path, name) => expect(viewNameFor(path)).toBe(name));

  it('keeps names unique, ignoring case', () => {
    expect(viewNameFor('/a/sales.csv', ['Sales', 'sales_2'])).toBe('sales_3');
  });

  it('quotes paths as literals that match only themselves', () => {
    expect(duckDbPathLiteral("/d/it's [1]*?.csv")).toBe("'/d/it''s [[]1][*][?].csv'");
    expect(() => duckDbPathLiteral('/d/\0')).toThrow(/NUL/);
    expect(createViewSql('a"b', "/d/x'.parquet", 'parquet')).toBe(`CREATE VIEW "a""b" AS SELECT * FROM read_parquet('/d/x''.parquet')`);
  });

  it('finds the files ATTACH names', () => {
    expect(attachedPaths("SELECT 1; ATTACH DATABASE IF NOT EXISTS '/d/it''s.duckdb' AS a (READ_ONLY)", '/x')).toEqual([resolve("/d/it's.duckdb")]);
    expect(attachedPaths("attach 'b.db'", '/x')).toContain(resolve('/x/b.db'));
  });

  it('knows data files from databases', () => {
    expect([dataFileFormat('/x/A.PARQUET'), dataFileFormat('/x/a.jsonl'), dataFileFormat('/x/a.duckdb'), dataFileFormat('/x/constructor')]).toEqual(['parquet', 'ndjson', undefined, undefined]);
    expect(duckDbFileIssue('/x/a.db')).toBeNull();
    expect(duckDbFileIssue('/x/a.xlsx')).toMatch(/Choose a DuckDB database or a data file/);
  });
});

describe('DuckDB errors', () => {
  const json = (fields: object) => new Error(JSON.stringify({ exception_type: 'Binder', exception_message: 'Nope', ...fields }));

  it('turns the byte offset into a character position', () => {
    expect(duckDbError(json({ position: '11', name: 'x' }), "SELECT 'é',x")).toMatchObject({ message: 'Binder Error: Nope', position: 11 });
    expect(duckDbError(json({ position: '7' }), 'SELECT x').position).toBe(8);
    expect(duckDbError(json({ position: '2', name: 'g2' }), 'SELECT * FROM v').position).toBeUndefined();
    expect(duckDbError(json({ position: '99' }), 'SELECT 1').position).toBeUndefined();
  });

  it('reads JSON after a prefix and plain text', () => {
    expect(duckDbError(new Error(`Failed: ${json({}).message}`)).message).toBe('Binder Error: Nope');
    expect(isFatalError(duckDbError(new Error('FATAL Error: database has been invalidated')))).toBe(true);
    expect(isFatalError(duckDbError(json({})))).toBe(false);
  });

  it('explains a locked file on macOS, Linux and Windows', () => {
    expect(openError(new Error('IO Error: Could not set lock on file "x": Conflicting lock is held in node (PID 42) by user a.'), '/x').message).toMatch(/\/x is locked: .*\(process 42\)/);
    expect(openError(new Error('IO Error: Cannot open file "x": The process cannot access the file because it is being used by another process.'), 'C:\\x').message).toMatch(/is locked/);
  });
});

describe('DuckDB SQL', () => {
  const table = { schema: 'main', name: 'T' };

  it('names the schema in generated statements, and leaves main out of text for the user', () => {
    expect(qualifiedName('duckdb', table)).toBe('"main"."T"');
    expect(qualifiedNameIfNeeded('duckdb', 'main', 'T')).toBe('T');
    expect(qualifiedNameIfNeeded('duckdb', 'shop', 'my t')).toBe('shop."my t"');
    expect([quoteIdentIfNeeded('duckdb', 'qualify'), quoteIdentIfNeeded('postgres', 'qualify')]).toEqual(['"qualify"', 'qualify']);
  });

  it('uses numbered placeholders, also in the preview', () => {
    const statement = buildEditStatement('duckdb', table, { kind: 'update', key: { id: 1 }, changes: { a: "it's ?" }, defaults: ['b'] });
    expect(statement.sql).toBe('UPDATE "main"."T" SET "a" = $1, "b" = DEFAULT WHERE "id" = $2');
    expect(renderForPreview('duckdb', statement)).toBe(`UPDATE "main"."T" SET "a" = 'it''s ?', "b" = DEFAULT WHERE "id" = 1`);
  });

  it('filters with ILIKE and refuses placeholders in the WHERE text', () => {
    const columns = [{ name: 'a', dataType: 'VARCHAR', nullable: true, isPrimaryKey: false, defaultValue: null }];
    const where = (text: string) => buildFilterWhere('duckdb', columns, { filters: [{ column: 'a', op: 'contains', value: '5%' }], search: '', where: text });
    expect(where("a <> '?'")).toEqual({ text: `CAST("a" AS TEXT) ILIKE $1 ESCAPE '!' AND (\na <> '?'\n)`, params: ['%5!%%'] });
    for (const text of ['a = ?', 'a = $1', 'a = $name']) expect(() => where(text)).toThrow(/placeholders/);
  });

  it('splits statements around dollar quotes, casts and structs', () => {
    const sql = "SELECT $$a;b$$; SELECT {'a': 1}::STRUCT(a INT); CREATE MACRO f(x) AS x; FROM t";
    expect(splitStatements(sql).map((s) => s.text)).toEqual(["SELECT $$a;b$$", "SELECT {'a': 1}::STRUCT(a INT)", 'CREATE MACRO f(x) AS x', 'FROM t']);
  });

  it.each<[string, readonly string[]]>([
    ['SELECT :a, $1, $name, ?', ['a', '$1', '$name', '?1']],
    ['SELECT :a::INT, x::DATE', ['a']],
    ["SELECT {'a':b, 'c': :d, e:f, \"g\" :h}", ['d']],
    ['SELECT l[1:2], l[:n], l[a:b], l[1 :n], f(x)[:n]', []],
    ['SELECT [:a, :b], x IN [:c]', ['a', 'b', 'c']],
    ["SELECT MAP {'k':v}, {'a': {'b':c}}", []],
    ['SELECT * FROM t WHERE a > :min AND :flag LIMIT :n', ['min', 'flag', 'n']],
    ["SELECT ':a', $$ :b $$, /* :c */ x := 1", []],
  ])('finds the parameters of %s', (sql, expected) => expect(findParameters(sql, 'duckdb').map((p) => p.name)).toEqual(expected));

  it('reads structs, lists and dollar quotes while completing', () => {
    expect(tokenize("{'a':b}", 'duckdb').map((t) => t.kind)).toEqual(['punct', 'string', 'punct', 'word', 'punct']);
    expect(tokenize('x[1] :p', 'duckdb').at(-1)?.kind).toBe('param');
    expect(insideStringOrComment('SELECT $$ab$$', 10, 'duckdb')).toBe(true);
  });

  it('formats DuckDB SQL without breaking it', () => {
    const sql = "select a::int, l[1:2], {'k': 1}, :p, $1 from 'x.parquet' qualify row_number() over () = 1";
    const formatted = formatSqlText(sql, 'duckdb', DEFAULT_FORMAT_SETTINGS);
    expect(formatted).toMatchObject({ ok: true });
    const squash = (text: string) => text.replace(/\s+/g, '').toLowerCase();
    expect(squash(formatted.ok ? formatted.text : '')).toBe(squash(sql));
  });
});

describe('DuckDB types in the grid', () => {
  it.each([
    ['HUGEINT', 'integer'], ['UBIGINT', 'integer'], ['UINTEGER', 'integer'], ['DECIMAL(18,2)', 'decimal'], ['TIMESTAMP_NS', 'datetime'], ['TIMESTAMP WITH TIME ZONE', 'datetime'],
    ['INTEGER[]', 'json'], ['TIMESTAMP[]', 'json'], ['VARCHAR[3]', 'json'], ['STRUCT(a INTEGER, b TIMESTAMP)', 'json'], ['MAP(VARCHAR, INTEGER)', 'json'], ['BLOB', 'binary'], ['STRUCT(a BLOB)', 'binary'], ['INTERVAL', 'string'],
  ])('edits %s as %s', (dataType, kind) => expect(editorKind({ dataType })).toBe(kind));

  it('leaves PostgreSQL arrays and intervals as text', () => {
    expect([editorKind({ dataType: 'integer[]' }), editorKind({ dataType: 'interval' })]).not.toContain('json');
  });

  it('checks only exactly comparable types for concurrent changes', () => {
    expect(['UBIGINT', 'HUGEINT', 'TIMESTAMP_MS', "ENUM('a')", 'VARCHAR', 'DECIMAL(5,2)'].every(isComparableType)).toBe(true);
    expect(['DOUBLE', 'INTEGER[]', 'STRUCT(a INTEGER)', 'MAP(INTEGER, INTEGER)', 'INTERVAL', 'BIT'].some(isComparableType)).toBe(false);
    expect(enumLabels("ENUM('a', 'it''s', 'x, y')")).toEqual(['a', "it's", 'x, y']);
  });

  it('copies rows as INSERT', () => {
    const block = { columns: ['a'], rows: [["it's"]] } as unknown as Parameters<typeof toInsert>[0];
    expect(toInsert(block, { dialect: 'duckdb', table: { schema: 'main', name: 't' } } as Parameters<typeof toInsert>[1])).toBe(`INSERT INTO "t" ("a") VALUES ('it''s');`);
  });
});

describe('DuckDB connections', () => {
  const base = { id: '1', name: 'n', dialect: 'duckdb' };

  it('need a supported file and nothing else', () => {
    expect(validateConnection({ ...base, filePath: '/d/sales.parquet', host: 'ignored' })).toMatchObject({ ok: true, value: { dialect: 'duckdb', filePath: '/d/sales.parquet', host: '', port: 0 } });
    expect(validateConnection({ ...base, filePath: '' })).toEqual({ ok: false, errors: ['Database file is required'] });
    expect(validateConnection({ ...base, filePath: '/d/x.txt' })).toMatchObject({ ok: false });
  });

  it('come from duckdb:/// URLs', () => {
    const parsed = parseConnectionUrl('duckdb:///data/my%20sales.parquet');
    expect(parsed).toMatchObject({ ok: true, value: { dialect: 'duckdb', filePath: '/data/my sales.parquet' } });
    expect(parsed.ok && suggestConnectionName(parsed.value)).toBe('my sales.parquet');
    expect(parseConnectionUrl('duckdb:///C:/d/x.duckdb')).toMatchObject({ value: { filePath: 'C:/d/x.duckdb' } });
    for (const url of ['duckdb://', 'duckdb:///:memory:', 'duckdb:///d/x.exe', 'duckdb:relative.db']) expect(parseConnectionUrl(url), url).toMatchObject({ ok: false });
  });

  it('have a name, a logo and only the actions that work', () => {
    expect(DIALECTS.map((d) => DIALECT_NAME[d])).toEqual(['PostgreSQL', 'MySQL', 'SQLite', 'DuckDB']);
    for (const dialect of DIALECTS) {
      for (const variant of ['light-on', 'light-off', 'dark-on', 'dark-off']) {
        expect(readFileSync(join(__dirname, `../../media/db/${dialect}-${variant}.svg`), 'utf8')).toMatch(/^<svg /);
      }
    }
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { contributes: { menus: Record<string, { command: string; when?: string }[]> } };
    const shown = (command: string, viewItem: string) =>
      pkg.contributes.menus['view/item/context'].some((m) => m.command === `dataStudio.${command}` && evaluateWhen(m.when ?? '', { view: 'dataStudio.connections', viewItem }));
    for (const connected of [true, false]) {
      const duckdb = connectionContextValue('duckdb', connected);
      const sqlite = connectionContextValue('sqlite', connected);
      for (const command of ['openMonitor', 'backupDatabase', 'restoreDatabase', 'createDatabase']) {
        expect([shown(command, duckdb), shown(command, sqlite)], command).toEqual([false, true]);
      }
      for (const command of ['newQuery', 'editConnection', 'removeConnection', 'duplicateConnection', 'moveToFolder', 'showErDiagram', 'newTable', connected ? 'disconnect' : 'connect']) {
        expect([shown(command, duckdb), shown(command, sqlite)], command).toEqual([true, true]);
      }
    }
    const schema = schemaContextValue('duckdb');
    expect(['createSchema', 'dropSchema', 'newTable', 'showErDiagram', 'renameSchema', 'createDatabase'].map((c) => shown(c, schema))).toEqual([true, true, true, true, false, false]);
  });

  it('offer CASCADE only for schemas, where it does not drop unrelated tables', () => {
    expect([offersCascade('duckdb', 'schema'), offersCascade('duckdb', 'sequence'), offersCascade('duckdb', 'relation')]).toEqual([true, false, false]);
    expect([canDropObject('duckdb', 'index'), canDropObject('duckdb', 'constraint'), canRenameObject('duckdb', 'index')]).toEqual([true, false, false]);
  });
});

describe('DuckDB plans', () => {
  it('gives each operator the time of its inputs too', () => {
    const scan = { name: 'SEQ_SCAN', timing: 0.002, intermediate_rows: 9, rows_scanned: 100, extra_info: { Table: 'm.main.t', 'Estimated Cardinality': '10' }, children: [] };
    const raw = JSON.stringify({ query: { total_time: 0.004 }, operator: [{ name: 'RESULT_COLLECTOR', timing: 0, children: [{ name: 'EXPLAIN_ANALYZE', timing: 0, children: [{ name: 'HASH_GROUP_BY', timing: 0.001, intermediate_rows: 2, extra_info: {}, children: [scan] }] }] }] });
    expect(parseDuckDbPlan(raw)).toMatchObject({
      executionTimeMs: 4,
      root: { operation: 'Hash Group By', actualRows: 2, actualTimeMs: 3, children: [{ operation: 'Seq Scan', relation: 'm.main.t', estimatedRows: 10, actualTimeMs: 2 }] },
    });
    expect(() => parseDuckDbPlan('{}')).toThrow(/unexpected shape/);
  });
});
