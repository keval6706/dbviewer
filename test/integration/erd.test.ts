/**
 * ER diagram model read from real catalogs.
 *   docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import { LoadCancelled, loadErdModel } from '../../src/features/erd/loader';
import { erdTableId } from '../../src/shared/erdProtocol';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };
const progress = { report: () => undefined, isCancelled: () => false };

describe('ER model on PostgreSQL', () => {
  const pg = new PostgresAdapter(PG);

  beforeAll(async () => {
    await pg.connect();
    for (const sql of [
      'DROP SCHEMA IF EXISTS ds_erd_a CASCADE',
      'DROP SCHEMA IF EXISTS ds_erd_b CASCADE',
      'CREATE SCHEMA ds_erd_a',
      'CREATE SCHEMA ds_erd_b',
      'CREATE TABLE ds_erd_a.customers (id integer PRIMARY KEY, name text)',
      'CREATE TABLE ds_erd_a.orders (id integer PRIMARY KEY, customer_id integer REFERENCES ds_erd_a.customers(id), parent_id integer REFERENCES ds_erd_a.orders(id))',
      'CREATE TABLE ds_erd_b.invoices (id integer, order_id integer NOT NULL REFERENCES ds_erd_a.orders(id))',
      'CREATE TABLE ds_erd_b.lines (order_id integer, line_no integer, PRIMARY KEY (order_id, line_no))',
      'CREATE TABLE ds_erd_b.line_notes (order_id integer NOT NULL, line_no integer NOT NULL, UNIQUE (order_id, line_no), FOREIGN KEY (order_id, line_no) REFERENCES ds_erd_b.lines (order_id, line_no))',
      'CREATE VIEW ds_erd_a.v AS SELECT 1 AS one',
    ]) {
      await pg.query(sql, [], opts);
    }
  });

  afterAll(async () => {
    await pg.query('DROP SCHEMA IF EXISTS ds_erd_a CASCADE', [], opts).catch(() => undefined);
    await pg.query('DROP SCHEMA IF EXISTS ds_erd_b CASCADE', [], opts).catch(() => undefined);
    await pg.close();
  });

  it('reads tables, key columns and foreign keys, leaving views out', async () => {
    const reported: number[] = [];
    const model = await loadErdModel(pg, 'ER', ['ds_erd_a'], 300, { report: (done) => reported.push(done), isCancelled: () => false });
    expect(model.tables.map((t) => t.name)).toEqual(['customers', 'orders']);
    expect(reported).toEqual([1, 2]);
    const orders = model.tables.find((t) => t.name === 'orders')!;
    expect(orders.columns.map((c) => [c.name, c.primaryKey, c.foreignKey, c.nullable])).toEqual([
      ['id', true, false, false],
      ['customer_id', false, true, true],
      ['parent_id', false, true, true],
    ]);
    expect(model.relations.map((r) => [r.sourceTable, r.targetTable, r.sourceColumns[0]]).sort()).toEqual(
      [
        [erdTableId('ds_erd_a', 'orders'), erdTableId('ds_erd_a', 'customers'), 'customer_id'],
        [erdTableId('ds_erd_a', 'orders'), erdTableId('ds_erd_a', 'orders'), 'parent_id'],
      ].sort(),
    );
  });

  it('reads composite foreign keys as one relation, with unique keys for cardinality', async () => {
    const model = await loadErdModel(pg, 'ER', ['ds_erd_b'], 300, progress);
    const composite = model.relations.filter((r) => r.sourceTable === erdTableId('ds_erd_b', 'line_notes'));
    expect(composite).toHaveLength(1);
    expect(composite[0]).toMatchObject({ sourceColumns: ['order_id', 'line_no'], targetColumns: ['order_id', 'line_no'] });
    const notes = model.tables.find((t) => t.name === 'line_notes')!;
    expect(notes.uniqueKeys.map((k) => [...k].sort())).toEqual([['line_no', 'order_id']]);
    expect(model.tables.find((t) => t.name === 'lines')!.uniqueKeys.map((k) => [...k].sort())).toEqual([['line_no', 'order_id']]);
  });

  it('links tables across schemas and caps the table count', async () => {
    const both = await loadErdModel(pg, 'ER', ['ds_erd_a', 'ds_erd_b'], 300, progress);
    expect(both.relations.some((r) => r.sourceTable === erdTableId('ds_erd_b', 'invoices'))).toBe(true);
    const capped = await loadErdModel(pg, 'ER', ['ds_erd_a', 'ds_erd_b'], 2, progress);
    expect(capped.tables).toHaveLength(2);
    expect(capped.warnings[0]).toContain('first 2 of 5');
    expect(capped.relations.every((r) => capped.tables.some((t) => t.id === r.targetTable))).toBe(true);
  });

  it('stops when cancelled', async () => {
    await expect(loadErdModel(pg, 'ER', ['ds_erd_a'], 300, { report: () => undefined, isCancelled: () => true })).rejects.toBeInstanceOf(LoadCancelled);
  });
});

describe('ER model on MySQL', () => {
  const my = new MysqlAdapter(MY);
  const drop = ['DROP TABLE IF EXISTS ds_erd_child', 'DROP TABLE IF EXISTS ds_erd_parent'];

  beforeAll(async () => {
    await my.connect();
    for (const sql of [
      ...drop,
      'CREATE TABLE ds_erd_parent (id INT PRIMARY KEY)',
      'CREATE TABLE ds_erd_child (id INT PRIMARY KEY, parent_id INT, CONSTRAINT ds_erd_fk FOREIGN KEY (parent_id) REFERENCES ds_erd_parent(id))',
    ]) {
      await my.query(sql, [], opts);
    }
  });

  afterAll(async () => {
    for (const sql of drop) await my.query(sql, [], opts).catch(() => undefined);
    await my.close();
  });

  it('draws foreign keys between tables of one database', async () => {
    const model = await loadErdModel(my, 'ER', [MY.database], 2000, progress);
    const relation = model.relations.find((r) => r.name === 'ds_erd_fk');
    expect(relation).toMatchObject({ sourceTable: erdTableId(MY.database, 'ds_erd_child'), targetTable: erdTableId(MY.database, 'ds_erd_parent') });
  });
});

describe('ER model on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-erd-'));
  const filePath = join(dir, 'erd.db');
  writeFileSync(filePath, '');
  const lite = new SqliteAdapter({ filePath, wasmPath: resolve('node_modules/sql.js/dist/sql-wasm.wasm') });

  afterAll(async () => {
    await lite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads the main schema', async () => {
    await lite.connect();
    await lite.query('CREATE TABLE ds_erd_parent (id INTEGER PRIMARY KEY)', [], opts);
    await lite.query('CREATE TABLE ds_erd_child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES ds_erd_parent(id))', [], opts);
    const model = await loadErdModel(lite, 'ER', ['main'], 300, progress);
    expect(model.dialect).toBe('sqlite');
    expect(model.relations).toHaveLength(1);
    expect(model.relations[0].targetTable).toBe(erdTableId('main', 'ds_erd_parent'));
  });
});
