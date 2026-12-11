/**
 * Object management SQL against real servers: every generated statement must run and do what it says.
 *   docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { insertableColumns, pgIdentityColumns, pgIsDomain, pgOtherSessions, pgServerVersion, sqliteCreateSql, sqliteHasSequence } from '../../src/features/objects/catalog';
import { buildAddColumn, buildCreateIndex, buildDropColumn, buildRenameColumn } from '../../src/features/objects/sqlColumn';
import { buildCreateDatabase, buildCreateSchema, buildDropDatabase, buildDropSchema, buildRenameDatabase, buildRenameSchema } from '../../src/features/objects/sqlDatabase';
import { buildDropObject, buildRenameObject } from '../../src/features/objects/sqlObject';
import { buildDropRelation, buildDuplicateTable, buildRefreshMaterializedView, buildRenameRelation, buildTruncate } from '../../src/features/objects/sqlRelation';
import { newTableTemplate } from '../../src/features/objects/template';
import { splitStatements } from '../../src/sql/splitStatements';
import type { Dialect, TableRef } from '../../src/shared/types';
import { MY, PG } from './targets';

const opts = { maxRows: 1000 };

/** Runs statements as the object commands do: one transaction for several, plain queries otherwise. */
async function exec(adapter: DatabaseAdapter, statements: readonly string[], transactional = false): Promise<void> {
  if (transactional && statements.length > 1) {
    await adapter.executeInTransaction(statements.map((sql) => ({ sql, params: [] })));
    return;
  }
  for (const sql of statements) await adapter.query(sql, [], opts);
}

async function scalar(adapter: DatabaseAdapter, sql: string, params: readonly (string | number)[] = []): Promise<unknown> {
  const value = (await adapter.query(sql, params, opts)).rows[0]?.[0];
  // PostgreSQL returns bigint and numeric as strings.
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
}

async function tableNames(adapter: DatabaseAdapter, schema: string): Promise<string[]> {
  return (await adapter.listTables(schema)).map((t) => t.name).sort();
}

async function columnNames(adapter: DatabaseAdapter, table: TableRef): Promise<string[]> {
  return (await adapter.listColumns(table)).map((c) => c.name);
}

/** Template, rename, duplicate (structure and data), truncate, columns, index and drop: the same story on every dialect. */
async function tableLifecycle(adapter: DatabaseAdapter, dialect: Dialect, schema: string): Promise<void> {
  const t: TableRef = { schema, name: 'ds_obj items' };
  const template = newTableTemplate(dialect, t);
  for (const statement of splitStatements(template, dialect === 'mysql')) await adapter.query(statement.text, [], opts);
  expect(await columnNames(adapter, t)).toEqual(['id', 'name', 'created_at', 'updated_at']);
  const insert = dialect === 'mysql' ? `INSERT INTO \`${schema}\`.\`ds_obj items\` (name) VALUES ('a'), ('b')` : `INSERT INTO ${dialect === 'sqlite' ? '' : `"${schema}".`}"ds_obj items" (name) VALUES ('a'), ('b')`;
  await adapter.query(insert, [], opts);

  // Rename.
  await exec(adapter, [buildRenameRelation(dialect, 'table', t, 'ds_obj_things')]);
  const things: TableRef = { schema, name: 'ds_obj_things' };
  expect(await tableNames(adapter, schema)).toContain('ds_obj_things');

  // Duplicate: structure only, then structure and data.
  const createSql = dialect === 'sqlite' ? await sqliteCreateSql(adapter, things) : undefined;
  await exec(adapter, buildDuplicateTable(dialect, things, { newName: 'ds_obj_empty', withData: false, createSql }), true);
  expect(await scalar(adapter, `SELECT count(*) FROM ${q(dialect, schema, 'ds_obj_empty')}`)).toEqual(0);
  const columns = await insertableColumns(adapter, things);
  const identityColumns = dialect === 'postgres' ? await pgIdentityColumns(adapter, things) : undefined;
  if (dialect === 'postgres') expect(identityColumns).toEqual(['id']);
  await exec(adapter, buildDuplicateTable(dialect, things, { newName: 'ds_obj_full', withData: true, columns, identityColumns, createSql }), true);
  const full = q(dialect, schema, 'ds_obj_full');
  expect(await scalar(adapter, `SELECT count(*) FROM ${full}`)).toEqual(2);
  // The copy keeps its primary key and numbers new rows after the copied ones.
  await adapter.query(`INSERT INTO ${full} (name) VALUES ('c')`, [], opts);
  expect(await scalar(adapter, `SELECT max(id) FROM ${full}`)).toEqual(3);
  expect((await adapter.listColumns({ schema, name: 'ds_obj_full' })).find((c) => c.name === 'id')?.isPrimaryKey).toBe(true);

  // Truncate.
  await exec(adapter, buildTruncate(dialect, { schema, name: 'ds_obj_full' }, { restartIdentity: true }), true);
  expect(await scalar(adapter, `SELECT count(*) FROM ${full}`)).toEqual(0);

  // Columns.
  await exec(adapter, [buildAddColumn(dialect, things, { name: 'Score Value', type: dialect === 'mysql' ? 'INT' : 'integer', nullable: false, defaultValue: '7' })]);
  expect(await scalar(adapter, `SELECT ${qi(dialect, 'Score Value')} FROM ${q(dialect, schema, 'ds_obj_things')} ORDER BY id LIMIT 1`)).toEqual(7);
  await exec(adapter, [buildRenameColumn(dialect, things, 'Score Value', 'score')]);
  expect(await columnNames(adapter, things)).toContain('score');

  // Index on the new column, then drop the index and the column.
  await exec(adapter, [buildCreateIndex(dialect, things, { name: 'ds_obj_things_score_idx', columns: ['score', 'name'], unique: false })]);
  expect((await adapter.listIndexes(things)).map((i) => i.name)).toContain('ds_obj_things_score_idx');
  await exec(adapter, [buildDropObject(dialect, { kind: 'index', schema, name: 'ds_obj_things_score_idx', table: 'ds_obj_things' })]);
  expect((await adapter.listIndexes(things)).map((i) => i.name)).not.toContain('ds_obj_things_score_idx');
  await exec(adapter, [buildDropColumn(dialect, things, 'score')]);
  expect(await columnNames(adapter, things)).not.toContain('score');

  // Drop.
  for (const name of ['ds_obj_things', 'ds_obj_empty', 'ds_obj_full']) {
    await exec(adapter, [buildDropRelation(dialect, 'table', { schema, name })]);
  }
  expect((await tableNames(adapter, schema)).filter((n) => n.startsWith('ds_obj'))).toEqual([]);
}

function qi(dialect: Dialect, name: string): string {
  return dialect === 'mysql' ? `\`${name}\`` : `"${name}"`;
}

function q(dialect: Dialect, schema: string, name: string): string {
  return dialect === 'sqlite' ? qi(dialect, name) : `${qi(dialect, schema)}.${qi(dialect, name)}`;
}

describe('PostgreSQL object management', () => {
  const pg = new PostgresAdapter(PG);
  const s = 'ds_objects';

  beforeAll(async () => {
    await pg.connect();
    await pg.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`, [], opts);
    await pg.query(`DROP SCHEMA IF EXISTS ds_objects_renamed CASCADE`, [], opts);
    for (const db of ['ds_obj_db', 'ds_obj_db2']) await pg.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`, [], opts);
  });
  afterAll(async () => {
    await pg.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`, [], opts).catch(() => undefined);
    await pg.close();
  });

  it('creates, renames and drops a database', async () => {
    await exec(pg, [buildCreateDatabase('postgres', { name: 'ds_obj_db', template: 'template0', encoding: 'UTF8' })]);
    // A session on the database: rename fails until it is gone, drop WITH (FORCE) disconnects it.
    await exec(pg, [buildRenameDatabase('postgres', 'ds_obj_db', 'ds_obj_db2')]);
    const other = new PostgresAdapter({ ...PG, database: 'ds_obj_db2' });
    await other.connect();
    expect(await pgOtherSessions(pg, 'ds_obj_db2')).toBe(1);
    expect(await pgServerVersion(pg)).toBeGreaterThanOrEqual(130000);
    await expect(exec(pg, [buildDropDatabase('postgres', 'ds_obj_db2')])).rejects.toThrow(/other users|other session/);
    await exec(pg, [buildDropDatabase('postgres', 'ds_obj_db2', { force: true })]);
    await other.close().catch(() => undefined);
    expect(await pg.listDatabases()).not.toContain('ds_obj_db2');
  }, 30_000);

  it('creates, renames and drops a schema', async () => {
    await exec(pg, [buildCreateSchema('postgres', s)]);
    await pg.query(`CREATE TABLE ${s}.keep (id int)`, [], opts);
    await exec(pg, [buildRenameSchema('postgres', s, 'ds_objects_renamed')]);
    await expect(exec(pg, [buildDropSchema('postgres', 'ds_objects_renamed')])).rejects.toThrow(/depend/);
    await exec(pg, [buildDropSchema('postgres', 'ds_objects_renamed', { cascade: true })]);
    expect(await pg.listSchemas()).not.toContain('ds_objects_renamed');
    await exec(pg, [buildCreateSchema('postgres', s)]);
  });

  it('runs the table lifecycle', async () => {
    await tableLifecycle(pg, 'postgres', s);
  });

  it('duplicates a table with a generated column and truncates with CASCADE', async () => {
    await pg.query(`CREATE TABLE ${s}.parent (id serial PRIMARY KEY, price int, doubled int GENERATED ALWAYS AS (price * 2) STORED)`, [], opts);
    await pg.query(`CREATE TABLE ${s}.child (id int, parent_id int REFERENCES ${s}.parent(id))`, [], opts);
    await pg.query(`INSERT INTO ${s}.parent (price) VALUES (1), (2)`, [], opts);
    await pg.query(`INSERT INTO ${s}.child VALUES (1, 1)`, [], opts);
    const parent = { schema: s, name: 'parent' };
    const columns = await insertableColumns(pg, parent);
    expect(columns).toEqual(['id', 'price']);
    await exec(pg, buildDuplicateTable('postgres', parent, { newName: 'parent_copy', withData: true, columns, identityColumns: [] }), true);
    expect(await scalar(pg, `SELECT sum(doubled) FROM ${s}.parent_copy`)).toEqual(6);
    await expect(exec(pg, buildTruncate('postgres', parent))).rejects.toThrow(/foreign key/);
    await exec(pg, buildTruncate('postgres', parent, { cascade: true, restartIdentity: true }));
    expect(await scalar(pg, `SELECT count(*) FROM ${s}.child`)).toEqual(0);
  });

  it('drops a view and refreshes a materialized view', async () => {
    await pg.query(`CREATE TABLE ${s}.nums (n int PRIMARY KEY)`, [], opts);
    await pg.query(`CREATE VIEW ${s}.v AS SELECT n FROM ${s}.nums`, [], opts);
    await pg.query(`CREATE MATERIALIZED VIEW ${s}.mv AS SELECT count(*) AS c FROM ${s}.nums`, [], opts);
    await pg.query(`INSERT INTO ${s}.nums VALUES (1), (2)`, [], opts);
    const mv = { schema: s, name: 'mv' };
    await exec(pg, [buildRefreshMaterializedView('postgres', mv, false)]);
    expect(await scalar(pg, `SELECT c FROM ${s}.mv`)).toEqual(2);
    // CONCURRENTLY needs a unique index: the error surfaces, then it works once there is one.
    await expect(exec(pg, [buildRefreshMaterializedView('postgres', mv, true)])).rejects.toThrow(/concurrently/);
    await pg.query(`CREATE UNIQUE INDEX mv_c ON ${s}.mv (c)`, [], opts);
    await exec(pg, [buildRefreshMaterializedView('postgres', mv, true)]);
    await exec(pg, [buildRenameRelation('postgres', 'view', { schema: s, name: 'v' }, 'v2')]);
    await exec(pg, [buildDropRelation('postgres', 'view', { schema: s, name: 'v2' })]);
    await exec(pg, [buildDropRelation('postgres', 'materializedView', mv)]);
    expect(await tableNames(pg, s)).not.toContain('v2');
  });

  it('renames and drops sequences, types, domains, routines, triggers and constraints', async () => {
    await pg.query(`CREATE SEQUENCE ${s}.seq1`, [], opts);
    await pg.query(`CREATE TYPE ${s}.mood AS ENUM ('ok')`, [], opts);
    await pg.query(`CREATE DOMAIN ${s}.pos AS int CHECK (VALUE > 0)`, [], opts);
    await pg.query(`CREATE FUNCTION ${s}.add(a int, b int) RETURNS int LANGUAGE sql AS 'SELECT a + b'`, [], opts);
    await pg.query(`CREATE FUNCTION ${s}.trg() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'`, [], opts);
    await pg.query(`CREATE TABLE ${s}.tt (id int CONSTRAINT tt_pos CHECK (id > 0))`, [], opts);
    await pg.query(`CREATE TRIGGER tt_trg BEFORE INSERT ON ${s}.tt FOR EACH ROW EXECUTE FUNCTION ${s}.trg()`, [], opts);
    expect(await pgIsDomain(pg, s, 'pos')).toBe(true);
    expect(await pgIsDomain(pg, s, 'mood')).toBe(false);
    const run = async (kind: Parameters<typeof buildDropObject>[1]['kind'], name: string, extra = {}) => {
      const object = { kind, schema: s, name, ...extra };
      await exec(pg, [buildRenameObject('postgres', object, `${name}_r`)]);
      await exec(pg, [buildDropObject('postgres', { ...object, name: `${name}_r` })]);
    };
    await run('sequence', 'seq1');
    await run('type', 'mood');
    await run('type', 'pos', { isDomain: true });
    await run('routine', 'add', { signature: '(a integer, b integer)', routineKind: 'function' });
    await run('trigger', 'tt_trg', { table: 'tt' });
    await run('constraint', 'tt_pos', { table: 'tt' });
    const objects = await pg.listSchemaObjects(s);
    expect(objects.sequences).not.toContain('seq1_r');
    expect(objects.types.map((t) => t.name)).toEqual([]);
    expect(objects.routines.map((r) => r.name)).toEqual(['trg']);
  });
});

describe('MySQL object management', () => {
  const my = new MysqlAdapter(MY);
  const root = new MysqlAdapter({ ...MY, user: 'root', password: 'ds_test_root_pw' });
  const s = 'ds_test';

  beforeAll(async () => {
    await my.connect();
    await root.connect();
    await root.query('DROP DATABASE IF EXISTS ds_obj_db', [], opts);
    for (const t of ['ds_obj items', 'ds_obj_things', 'ds_obj_empty', 'ds_obj_full', 'ds_obj_child', 'ds_obj_parent']) {
      await my.query(`DROP TABLE IF EXISTS \`${t}\``, [], opts);
    }
  });
  afterAll(async () => {
    await root.query('DROP DATABASE IF EXISTS ds_obj_db', [], opts).catch(() => undefined);
    await Promise.all([my.close(), root.close()]);
  });

  it('creates and drops a database', async () => {
    await exec(root, [buildCreateDatabase('mysql', { name: 'ds_obj_db', charset: 'utf8mb4', collation: 'utf8mb4_bin' })]);
    expect(await scalar(root, `SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = 'ds_obj_db'`)).toBe('utf8mb4_bin');
    await exec(root, [buildDropDatabase('mysql', 'ds_obj_db')]);
    expect(await root.listSchemas()).not.toContain('ds_obj_db');
  });

  it('runs the table lifecycle', async () => {
    await tableLifecycle(my, 'mysql', s);
  });

  it('drops views, foreign keys, check constraints and triggers', async () => {
    await my.query('CREATE TABLE ds_obj_parent (id INT PRIMARY KEY, v INT, CONSTRAINT ds_obj_v CHECK (v > 0))', [], opts);
    await my.query('CREATE TABLE ds_obj_child (id INT, pid INT, CONSTRAINT ds_obj_fk FOREIGN KEY (pid) REFERENCES ds_obj_parent (id))', [], opts);
    await my.query('CREATE VIEW ds_obj_view AS SELECT id FROM ds_obj_parent', [], opts);
    await my.query('CREATE TRIGGER ds_obj_trg BEFORE INSERT ON ds_obj_parent FOR EACH ROW SET NEW.v = NEW.v', [], opts);
    const leaf = (kind: Parameters<typeof buildDropObject>[1]['kind'], name: string, table: string) => ({ kind, schema: s, name, table });
    await exec(my, [buildDropObject('mysql', leaf('foreignKey', 'ds_obj_fk', 'ds_obj_child'))]);
    expect(await my.listForeignKeys({ schema: s, name: 'ds_obj_child' })).toEqual([]);
    await exec(my, [buildDropObject('mysql', leaf('constraint', 'ds_obj_v', 'ds_obj_parent'))]);
    expect(await my.listConstraints({ schema: s, name: 'ds_obj_parent' })).toEqual([]);
    await exec(my, [buildDropObject('mysql', leaf('trigger', 'ds_obj_trg', 'ds_obj_parent'))]);
    expect(await my.listTriggers({ schema: s, name: 'ds_obj_parent' })).toEqual([]);
    await exec(my, [buildRenameRelation('mysql', 'view', { schema: s, name: 'ds_obj_view' }, 'ds_obj_view2')]);
    await exec(my, [buildDropRelation('mysql', 'view', { schema: s, name: 'ds_obj_view2' })]);
    await exec(my, [buildDropObject('mysql', leaf('index', 'PRIMARY', 'ds_obj_parent'))]);
    expect(await my.listIndexes({ schema: s, name: 'ds_obj_parent' })).toEqual([]);
    for (const t of ['ds_obj_child', 'ds_obj_parent']) await exec(my, [buildDropRelation('mysql', 'table', { schema: s, name: t })]);
  });
});

describe('SQLite object management', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-objects-'));
  const filePath = join(dir, 'objects.db');
  writeFileSync(filePath, '');
  const lite = new SqliteAdapter({ filePath, wasmPath: resolve('node_modules/sql.js/dist/sql-wasm.wasm') });

  beforeAll(() => lite.connect());
  afterAll(async () => {
    await lite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('runs the table lifecycle', async () => {
    await tableLifecycle(lite, 'sqlite', 'main');
  });

  it('keeps constraints when duplicating, resets AUTOINCREMENT and drops views and triggers', async () => {
    await lite.query('CREATE TABLE p (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE CHECK (length(code) > 1))', [], opts);
    await lite.query("INSERT INTO p (code) VALUES ('aa'), ('bb')", [], opts);
    await lite.query('CREATE VIEW pv AS SELECT * FROM p', [], opts);
    await lite.query('CREATE TRIGGER p_trg AFTER INSERT ON p BEGIN SELECT 1; END', [], opts);
    const p = { schema: 'main', name: 'p' };
    const createSql = await sqliteCreateSql(lite, p);
    await exec(lite, buildDuplicateTable('sqlite', p, { newName: 'p2', withData: true, columns: await insertableColumns(lite, p), createSql }), true);
    await expect(lite.query("INSERT INTO p2 (code) VALUES ('x')", [], opts)).rejects.toThrow(/CHECK/);
    await expect(lite.query("INSERT INTO p2 (code) VALUES ('aa')", [], opts)).rejects.toThrow(/UNIQUE/);
    expect(await sqliteHasSequence(lite, p)).toBe(true);
    await exec(lite, buildTruncate('sqlite', p, { resetSequence: true }), true);
    expect(await sqliteHasSequence(lite, p)).toBe(false);
    await lite.query("INSERT INTO p (code) VALUES ('cc')", [], opts);
    expect(await scalar(lite, 'SELECT id FROM p')).toBe(1);
    expect(() => buildRenameRelation('sqlite', 'view', { schema: 'main', name: 'pv' }, 'pv2')).toThrow(/cannot rename a view/);
    await exec(lite, [buildDropObject('sqlite', { kind: 'trigger', schema: 'main', name: 'p_trg', table: 'p' })]);
    expect(await lite.listTriggers(p)).toEqual([]);
    await exec(lite, [buildDropRelation('sqlite', 'view', { schema: 'main', name: 'pv' })]);
    expect(await tableNames(lite, 'main')).toEqual(['p', 'p2']);
  });
});
