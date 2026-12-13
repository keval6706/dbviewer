/** The features that read or change a DuckDB database: catalog, DDL, object actions, plans, scripts and exports. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbAdapter } from '../../src/adapters/duckdb/adapter';
import { generateDdl, generateEditScript } from '../../src/features/ddl/generate';
import type { DdlTarget, ObjectKind } from '../../src/features/ddl/target';
import { loadErdModel } from '../../src/features/erd/loader';
import { catalogCreateSql, insertableColumns, renameProblem } from '../../src/features/objects/catalog';
import { buildAddColumn, buildCreateIndex, buildDropColumn, buildRenameColumn } from '../../src/features/objects/sqlColumn';
import { buildCreateSchema, buildDropSchema } from '../../src/features/objects/sqlDatabase';
import { buildDropObject } from '../../src/features/objects/sqlObject';
import { buildDropRelation, buildDuplicateTable, buildRenameRelation, buildTruncate } from '../../src/features/objects/sqlRelation';
import { newTableTemplate } from '../../src/features/objects/template';
import { bindParameters } from '../../src/features/parameters/namedParameters';
import { buildPlan, explainVariants } from '../../src/features/plan/explainSql';
import { findReferencingKeys } from '../../src/features/relationships/referencingKeys';
import { writeQueryToFile } from '../../src/features/runToFile/writeToFile';
import { runScript } from '../../src/features/scripts/scriptRunner';
import type { TableRef } from '../../src/shared/types';
import { splitStatements } from '../../src/sql/splitStatements';
import { duckDbSandbox, newDatabase, rows, run } from '../helpers/duckdbFiles';
import { removeFolder } from '../helpers/files';

const dir = duckDbSandbox();
let db: DuckDbAdapter;
const scope = { connectionId: 'c' };
const orders: TableRef = { schema: 'shop', name: 'orders' };

beforeAll(async () => {
  db = await newDatabase(dir, 'features.duckdb', [
    'CREATE SCHEMA shop',
    'CREATE SEQUENCE shop.order_ids',
    "CREATE TYPE shop.state AS ENUM ('new', 'it''s sent')",
    'CREATE TABLE shop.customers (id INTEGER PRIMARY KEY, email VARCHAR UNIQUE)',
    `CREATE TABLE shop.orders (id BIGINT PRIMARY KEY DEFAULT nextval('shop.order_ids'), customer_id INTEGER NOT NULL REFERENCES shop.customers(id),
       state shop.state DEFAULT 'new', net DECIMAL(10,2) CHECK (net >= 0), gross DECIMAL(12,2) GENERATED ALWAYS AS (net * 1.2) VIRTUAL)`,
    'CREATE INDEX orders_by_customer ON shop.orders (customer_id, lower(state::VARCHAR))',
    "COMMENT ON TABLE shop.orders IS 'what''s sold'",
    "COMMENT ON COLUMN shop.orders.net IS 'before tax'",
    'CREATE VIEW shop.big_orders AS SELECT * FROM shop.orders WHERE net > 100',
    'CREATE MACRO shop.add_tax(x) AS x * 1.2',
    'CREATE MACRO shop.first_orders(n) AS TABLE SELECT * FROM shop.orders LIMIT n',
    "INSERT INTO shop.customers VALUES (1, 'a@x'), (2, 'b@x')",
    'INSERT INTO shop.orders (customer_id, net) SELECT 1 + range % 2, range FROM range(10)',
  ]);
});
afterAll(async () => {
  await db.close();
  removeFolder(dir);
});

describe('DuckDB catalog', () => {
  it('lists schemas, tables and views without internal ones', async () => {
    expect(await db.listSchemas()).toEqual(['main', 'shop']);
    expect((await db.listTables('shop')).map((t) => [t.name, t.kind])).toEqual([['big_orders', 'view'], ['customers', 'table'], ['orders', 'table']]);
    expect(await db.listTables('main')).toEqual([]);
  });

  it('describes columns', async () => {
    expect(await db.listColumns(orders)).toEqual([
      { name: 'id', dataType: 'BIGINT', nullable: false, isPrimaryKey: true, defaultValue: expect.stringContaining('nextval') as string },
      { name: 'customer_id', dataType: 'INTEGER', nullable: false, isPrimaryKey: false, defaultValue: null },
      { name: 'state', dataType: "ENUM('new', 'it''s sent')", nullable: true, isPrimaryKey: false, defaultValue: "'new'", enumValues: ['new', "it's sent"] },
      { name: 'net', dataType: 'DECIMAL(10,2)', nullable: true, isPrimaryKey: false, defaultValue: null },
      { name: 'gross', dataType: 'DECIMAL(12,2)', nullable: true, isPrimaryKey: false, defaultValue: expect.any(String) as string, generated: true },
    ]);
  });

  it('lists keys, indexes, constraints, sequences, types and macros', async () => {
    const indexes = await db.listIndexes(orders);
    expect(indexes.map((i) => [i.columns, i.unique, i.primary])).toEqual([[['id'], true, true], [['customer_id', expect.stringContaining('lower')], false, false]]);
    expect(await db.listForeignKeys(orders)).toMatchObject([{ columns: ['customer_id'], refSchema: 'shop', refTable: 'customers', refColumns: ['id'] }]);
    expect(await db.listConstraints(orders)).toMatchObject([{ type: 'check', definition: expect.stringContaining('net') as string }]);
    expect(await db.listConstraints({ schema: 'shop', name: 'customers' })).toMatchObject([{ type: 'unique', definition: 'UNIQUE(email)' }]);
    expect(await db.listSchemaObjects('shop')).toEqual({
      routines: [
        { name: 'add_tax', kind: 'function', signature: '(x)', returns: '' },
        { name: 'first_orders', kind: 'function', signature: '(n)', returns: 'TABLE' },
      ],
      sequences: ['order_ids'],
      types: [{ name: 'state', kind: 'enum', details: ['new', "it's sent"] }],
    });
  });

  it('finds tables that refer to a row, and draws the ER model', async () => {
    expect(await findReferencingKeys(db, { schema: 'shop', name: 'customers' })).toMatchObject([{ schema: 'shop', table: 'orders', columns: ['customer_id'], refColumns: ['id'] }]);
    const model = await loadErdModel(db, 'ER', ['shop'], 100, { report: () => undefined, isCancelled: () => false });
    expect(model.tables.map((t) => t.name)).toEqual(['customers', 'orders']);
    expect(model.relations).toHaveLength(1);
  });
});

describe('DuckDB definitions', () => {
  const relation = (name: string, kind: 'table' | 'view'): DdlTarget => ({ kind: 'relation', scope, schema: 'shop', name, relation: kind });
  const object = (kind: ObjectKind, name: string): DdlTarget => ({ kind: 'object', scope, object: kind, schema: 'shop', name, table: 'orders' });

  it('recreates every object from its CREATE statement', async () => {
    const targets = [object('sequence', 'order_ids'), object('type', 'state'), relation('customers', 'table'), relation('orders', 'table'), relation('big_orders', 'view'), object('routine', 'add_tax'), object('routine', 'first_orders')];
    const scripts = [];
    for (const target of targets) scripts.push(await generateDdl(db, target));
    const copy = await newDatabase(dir, 'copy.duckdb', ['CREATE SCHEMA shop']);
    for (const statement of splitStatements(scripts.join('\n'))) await run(copy, statement.text);
    expect(await copy.listColumns(orders)).toEqual(await db.listColumns(orders));
    expect(await copy.listSchemaObjects('shop')).toEqual(await db.listSchemaObjects('shop'));
    expect(scripts[3]).toContain("COMMENT ON TABLE \"shop\".\"orders\" IS 'what''s sold'");
    expect(scripts[3]).toContain('before tax');
    await copy.close();
  });

  it('edits views and macros in place', async () => {
    const view = await generateEditScript(db, relation('big_orders', 'view'));
    expect(view).toContain('CREATE OR REPLACE VIEW');
    for (const statement of splitStatements(view.replace('100', '5'))) await run(db, statement.text);
    expect(await rows(db, 'SELECT count(*) FROM shop.big_orders')).toEqual([[4]]);
    const macro = await generateEditScript(db, object('routine', 'add_tax'));
    for (const statement of splitStatements(macro)) await run(db, statement.text);
    expect(await rows(db, 'SELECT shop.add_tax(10)')).toEqual([['12.0']]);
  });

  it('shows the index, and the table for constraints', async () => {
    expect(await generateDdl(db, object('index', 'orders_by_customer'))).toMatch(/^CREATE INDEX orders_by_customer/);
    expect(await generateDdl(db, object('constraint', 'x'))).toMatch(/^CREATE TABLE shop\.orders/);
    await expect(generateDdl(db, object('index', 'orders_id_pkey'))).rejects.toThrow(/belongs to a key/);
    await expect(generateDdl(db, object('trigger', 'x'))).rejects.toThrow(/DuckDB/);
  });
});

describe('DuckDB object actions', () => {
  it('creates, changes, copies and drops tables, columns, indexes and schemas', async () => {
    const d = 'duckdb' as const;
    const t: TableRef = { schema: 'work', name: 'we ird' };
    await run(db, buildCreateSchema(d, 'work'));
    await run(db, newTableTemplate(d, t));
    await run(db, buildAddColumn(d, t, { name: 'n', type: 'INTEGER', nullable: false, defaultValue: '7' }));
    await run(db, buildRenameColumn(d, t, 'n', 'count'));
    await run(db, `INSERT INTO work."we ird" (name) VALUES ('a'), ('b')`);
    await run(db, buildCreateIndex(d, t, { name: 'ix', columns: ['name'], unique: true }));
    await run(db, buildDropObject(d, { kind: 'index', schema: 'work', name: 'ix', table: 'we ird' }));
    const copy = buildDuplicateTable(d, t, { newName: 'copy', withData: true, columns: await insertableColumns(db, t), createSql: await catalogCreateSql(db, t) });
    await db.executeInTransaction(copy.map((sql) => ({ sql, params: [] })));
    expect(await rows(db, 'SELECT name, "count" FROM work."copy" ORDER BY name')).toEqual([['a', 7], ['b', 7]]);
    await run(db, buildDropColumn(d, t, 'count'));
    for (const sql of buildTruncate(d, t)) await run(db, sql);
    expect(await rows(db, 'SELECT count(*) FROM work."we ird"')).toEqual([[0]]);
    await run(db, buildRenameRelation(d, 'table', t, 'plain'));
    await run(db, 'CREATE VIEW work.v AS SELECT 1 AS a');
    await run(db, buildRenameRelation(d, 'view', { schema: 'work', name: 'v' }, 'w'));
    await run(db, buildDropRelation(d, 'view', { schema: 'work', name: 'w' }));
    expect((await db.listTables('work')).map((x) => x.name)).toEqual(['copy', 'plain']);
    await expect(run(db, buildDropSchema(d, 'work'))).rejects.toThrow(/depend/);
    await run(db, buildDropSchema(d, 'work', { cascade: true }));
    expect(await db.listSchemas()).toEqual(['main', 'shop']);
  });

  it('refuses to rename a table whose foreign key DuckDB would lose', async () => {
    expect(await renameProblem(db, orders)).toMatch(/foreign key to customers/);
    expect(await renameProblem(db, { schema: 'shop', name: 'customers' })).toBeUndefined();
  });

  it('copies a table with a generated column and drops macros, sequences and types', async () => {
    const copy = buildDuplicateTable('duckdb', orders, { newName: 'orders2', withData: true, columns: await insertableColumns(db, orders), createSql: await catalogCreateSql(db, orders) });
    await db.executeInTransaction(copy.map((sql) => ({ sql, params: [] })));
    expect(await rows(db, 'SELECT sum(gross) FROM shop.orders2')).toEqual([['54.00']]);
    for (const sql of ['CREATE MACRO shop.m(x) AS x', 'CREATE SEQUENCE shop.s', "CREATE TYPE shop.e AS ENUM ('a')"]) await run(db, sql);
    for (const [kind, name] of [['routine', 'm'], ['sequence', 's'], ['type', 'e']] as const) {
      await run(db, buildDropObject('duckdb', { kind, schema: 'shop', name }));
    }
    expect((await db.listSchemaObjects('shop')).sequences).toEqual(['order_ids']);
  });
});

describe('DuckDB plans, scripts, parameters and exports', () => {
  const sql = 'SELECT c.email, sum(o.net) FROM shop.orders o JOIN shop.customers c ON c.id = o.customer_id GROUP BY c.email';

  it.each([false, true])('shows the plan (analyze: %s)', async (analyze) => {
    const [variant] = explainVariants('duckdb', sql, analyze);
    const plan = buildPlan('duckdb', sql, variant, await run(db, variant.sql));
    expect(JSON.stringify(plan.root)).toMatch(/orders/);
    expect(plan.root.operation).not.toMatch(/Explain|Collector/);
    expect(plan.root.actualRows).toBe(analyze ? 2 : null);
    expect(plan.executionTimeMs === null).toBe(!analyze);
    expect(plan.hottestId === null).toBe(!analyze);
  });

  it('runs a script in one transaction, and undoes it when a statement fails', async () => {
    const statements = ['CREATE TABLE s (a INT)', 'INSERT INTO s VALUES (1)', 'INSERT INTO nope VALUES (1)'];
    const result = await runScript({ adapter: db, statements, options: { transaction: true, stopOnError: true } });
    expect(result.summary.phase).toBe('failed');
    expect(await db.listTables('main')).toEqual([]);
  });

  it('binds :name parameters next to casts, slices and structs', async () => {
    const bound = bindParameters("SELECT :a::INT + 1, [10, 20, 30][1:2], {'k': :b}, {'k':1}", 'duckdb', { a: '4', b: 'x' });
    expect(await rows(db, bound.sql, bound.params)).toEqual([[5, '[10,20]', '{"k":"x"}', '{"k":1}']]);
  });

  it('writes a whole result to a file', async () => {
    const path = join(dir, 'out.csv');
    const outcome = await writeQueryToFile(db, {
      sql: "SELECT range AS n, 'x,y' AS s FROM range(50000)", params: [], filePath: path, format: 'csv', sheetName: 'r', signal: new AbortController().signal,
    });
    expect(outcome.rows).toBe(50000);
    const lines = readFileSync(path, 'utf8').trimEnd().split('\r\n');
    expect([lines.length, lines[0], lines[50000]]).toEqual([50001, 'n,s', '49999,"x,y"']);
  });
});
