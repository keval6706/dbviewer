/**
 * Schema browsing (databases, indexes, foreign keys, enums, functions, triggers…) against the
 * Postgres and MySQL containers. Start them first:
 *   docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter, enumValuesOf } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };

describe('PostgreSQL catalog', () => {
  const pg = new PostgresAdapter(PG);
  const t = { schema: 'ds_cat', name: 'orders' };

  beforeAll(async () => {
    await pg.connect();
    for (const sql of [
      'DROP SCHEMA IF EXISTS ds_cat CASCADE',
      'CREATE SCHEMA ds_cat',
      "CREATE TYPE ds_cat.status AS ENUM ('new', 'paid', 'shipped')",
      'CREATE DOMAIN ds_cat.positive AS integer CHECK (VALUE > 0)',
      'CREATE TABLE ds_cat.customers (id integer PRIMARY KEY, email text UNIQUE NOT NULL)',
      `CREATE TABLE ds_cat.orders (
         id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
         customer_id integer NOT NULL REFERENCES ds_cat.customers(id) ON DELETE CASCADE,
         status ds_cat.status NOT NULL DEFAULT 'new',
         qty ds_cat.positive,
         placed_at timestamptz NOT NULL DEFAULT now(),
         CONSTRAINT qty_small CHECK (qty < 1000))`,
      'CREATE INDEX orders_customer_idx ON ds_cat.orders (customer_id, placed_at)',
      'CREATE INDEX orders_lower_idx ON ds_cat.orders (abs(customer_id))',
      'CREATE SEQUENCE ds_cat.invoice_no',
      'CREATE VIEW ds_cat.paid AS SELECT * FROM ds_cat.orders WHERE status = \'paid\'',
      'CREATE MATERIALIZED VIEW ds_cat.totals AS SELECT customer_id, count(*) FROM ds_cat.orders GROUP BY 1',
      'CREATE FUNCTION ds_cat.add(a integer, b integer) RETURNS integer LANGUAGE sql AS $$ SELECT a + b $$',
      'CREATE FUNCTION ds_cat.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
      'CREATE TRIGGER orders_touch BEFORE INSERT OR UPDATE ON ds_cat.orders FOR EACH ROW EXECUTE FUNCTION ds_cat.touch()',
    ]) {
      await pg.query(sql, [], opts);
    }
    await pg.query('DROP DATABASE IF EXISTS ds_second', [], opts);
    await pg.query('CREATE DATABASE ds_second', [], opts);
  });

  afterAll(async () => {
    await pg.query('DROP SCHEMA IF EXISTS ds_cat CASCADE', [], opts).catch(() => undefined);
    await pg.query('DROP DATABASE IF EXISTS ds_second', [], opts).catch(() => undefined);
    await pg.close();
  });

  it('lists every database on the server, not only the one connected to', async () => {
    const databases = await pg.listDatabases();
    expect(databases).toEqual(expect.arrayContaining(['ds_test', 'ds_second', 'postgres']));
    expect(databases).not.toContain('template0');
    const other = new PostgresAdapter({ ...PG, database: 'ds_second' });
    await other.connect();
    expect(await other.listSchemas()).toContain('public');
    await other.close();
  });

  it('separates tables, views and materialized views', async () => {
    const kinds = Object.fromEntries((await pg.listTables('ds_cat')).map((x) => [x.name, x.kind]));
    expect(kinds).toEqual({ customers: 'table', orders: 'table', paid: 'view', totals: 'materializedView' });
  });

  it('lists enums with their values, domains, functions and sequences', async () => {
    const objects = await pg.listSchemaObjects('ds_cat');
    expect(objects.types).toEqual(
      expect.arrayContaining([
        { name: 'status', kind: 'enum', details: ['new', 'paid', 'shipped'] },
        { name: 'positive', kind: 'domain', details: ['integer'] },
      ]),
    );
    expect(objects.routines.map((r) => `${r.name}${r.signature}`)).toEqual(['add(a integer, b integer)', 'touch()']);
    expect(objects.routines[0].returns).toBe('integer');
    expect(objects.sequences).toContain('invoice_no');
    // The identity column's own sequence is listed too; the view's row type is not a "type".
    expect(objects.types.map((x) => x.name)).not.toContain('paid');
  });

  it('lists indexes, foreign keys, constraints and triggers of a table', async () => {
    const indexes = await pg.listIndexes(t);
    expect(indexes[0]).toMatchObject({ name: 'orders_pkey', primary: true, unique: true, columns: ['id'], method: 'btree' });
    expect(indexes.find((i) => i.name === 'orders_customer_idx')).toMatchObject({ unique: false, columns: ['customer_id', 'placed_at'] });
    expect(indexes.find((i) => i.name === 'orders_lower_idx')?.columns[0]).toMatch(/abs/);

    expect(await pg.listForeignKeys(t)).toEqual([
      expect.objectContaining({ columns: ['customer_id'], refSchema: 'ds_cat', refTable: 'customers', refColumns: ['id'], onDelete: 'CASCADE', onUpdate: 'NO ACTION' }),
    ]);
    expect(await pg.listConstraints(t)).toEqual([{ name: 'qty_small', type: 'check', definition: expect.stringMatching(/^CHECK \(.*qty.*< 1000\)+$/) }]);
    const [trigger] = await pg.listTriggers(t);
    expect(trigger).toMatchObject({ name: 'orders_touch', when: 'BEFORE INSERT OR UPDATE' });
  });

  it('reports enum values and identity defaults on columns', async () => {
    const columns = await pg.listColumns(t);
    expect(columns.find((c) => c.name === 'status')?.enumValues).toEqual(['new', 'paid', 'shipped']);
    expect(columns.find((c) => c.name === 'id')?.defaultValue).toMatch(/IDENTITY/);
    expect(columns.find((c) => c.name === 'qty')?.enumValues).toBeUndefined();
  });
});

describe('MySQL catalog', () => {
  const my = new MysqlAdapter(MY);
  const t = { schema: 'ds_test', name: 'ds_orders' };

  beforeAll(async () => {
    await my.connect();
    for (const sql of [
      'DROP TABLE IF EXISTS ds_orders',
      'DROP TABLE IF EXISTS ds_customers',
      'DROP PROCEDURE IF EXISTS ds_touch',
      'CREATE TABLE ds_customers (id INT PRIMARY KEY)',
      `CREATE TABLE ds_orders (
         id INT AUTO_INCREMENT PRIMARY KEY,
         customer_id INT NOT NULL,
         status ENUM('new','it''s paid') NOT NULL DEFAULT 'new',
         tags SET('a','b'),
         qty INT,
         CONSTRAINT qty_small CHECK (qty < 1000),
         INDEX by_customer (customer_id, status),
         CONSTRAINT fk_customer FOREIGN KEY (customer_id) REFERENCES ds_customers(id) ON DELETE CASCADE)`,
      'CREATE TRIGGER ds_orders_bi BEFORE INSERT ON ds_orders FOR EACH ROW SET NEW.qty = COALESCE(NEW.qty, 1)',
      'CREATE PROCEDURE ds_touch() SELECT 1',
    ]) {
      await my.query(sql, [], opts);
    }
  });

  afterAll(async () => {
    for (const sql of ['DROP TABLE IF EXISTS ds_orders', 'DROP TABLE IF EXISTS ds_customers', 'DROP PROCEDURE IF EXISTS ds_touch']) {
      await my.query(sql, [], opts).catch(() => undefined);
    }
    await my.close();
  });

  it('lists indexes, foreign keys, check constraints, triggers and routines', async () => {
    const indexes = await my.listIndexes(t);
    expect(indexes[0]).toMatchObject({ name: 'PRIMARY', primary: true, columns: ['id'] });
    expect(indexes.find((i) => i.name === 'by_customer')).toMatchObject({ unique: false, columns: ['customer_id', 'status'] });
    expect(await my.listForeignKeys(t)).toEqual([
      expect.objectContaining({ name: 'fk_customer', columns: ['customer_id'], refTable: 'ds_customers', refColumns: ['id'], onDelete: 'CASCADE' }),
    ]);
    expect((await my.listConstraints(t)).map((c) => c.name)).toEqual(['qty_small']);
    expect(await my.listTriggers(t)).toEqual([expect.objectContaining({ name: 'ds_orders_bi', when: 'BEFORE INSERT' })]);
    expect((await my.listSchemaObjects('ds_test')).routines).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'ds_touch', kind: 'procedure' })]),
    );
  });

  it('reports enum and set values and auto_increment defaults on columns', async () => {
    const columns = await my.listColumns(t);
    expect(columns.find((c) => c.name === 'status')?.enumValues).toEqual(['new', "it's paid"]);
    expect(columns.find((c) => c.name === 'tags')).toMatchObject({ enumValues: ['a', 'b'], multiValue: true });
    expect(columns.find((c) => c.name === 'id')?.defaultValue).toMatch(/auto_increment/);
    expect(enumValuesOf("enum('x','y''z')")).toEqual({ enumValues: ['x', "y'z"] });
  });
});

describe('SQLite catalog', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-cat-'));
  const filePath = join(dir, 'cat.db');
  writeFileSync(filePath, '');
  const lite = new SqliteAdapter({ filePath, wasmPath: join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm') });
  const t = { schema: 'main', name: 'orders' };

  beforeAll(async () => {
    await lite.connect();
    for (const sql of [
      'CREATE TABLE customers (id INTEGER PRIMARY KEY)',
      'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE, code TEXT UNIQUE)',
      'CREATE INDEX orders_customer ON orders (customer_id)',
      'CREATE TRIGGER orders_ai AFTER INSERT ON orders BEGIN SELECT 1; END',
    ]) {
      await lite.query(sql, [], opts);
    }
  });

  afterAll(() => lite.close());

  it('lists indexes, foreign keys and triggers', async () => {
    const indexes = await lite.listIndexes(t);
    expect(indexes.find((i) => i.name === 'orders_customer')).toMatchObject({ columns: ['customer_id'], unique: false });
    expect(indexes.some((i) => i.unique && i.columns[0] === 'code')).toBe(true);
    expect(await lite.listForeignKeys(t)).toEqual([expect.objectContaining({ columns: ['customer_id'], refTable: 'customers', onDelete: 'CASCADE' })]);
    expect(await lite.listTriggers(t)).toEqual([expect.objectContaining({ name: 'orders_ai', when: 'AFTER INSERT' })]);
  });
});
