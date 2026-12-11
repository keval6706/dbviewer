import { describe, expect, it } from 'vitest';
import { buildAddColumn, buildCreateIndex, buildDropColumn, buildRenameColumn } from '../../src/features/objects/sqlColumn';
import {
  buildCreateDatabase,
  buildCreateSchema,
  buildDropDatabase,
  buildDropSchema,
  buildRenameDatabase,
  buildRenameSchema,
} from '../../src/features/objects/sqlDatabase';
import { buildDropObject, buildRenameObject, canDropObject, canRenameObject, type LeafObject } from '../../src/features/objects/sqlObject';
import {
  buildDropRelation,
  buildDuplicateTable,
  buildPgResyncIdentity,
  buildRefreshMaterializedView,
  buildRenameRelation,
  buildTruncate,
  renameCreateTable,
} from '../../src/features/objects/sqlRelation';
import { newTableTemplate } from '../../src/features/objects/template';
import { UnsupportedError } from '../../src/features/objects/unsupported';

const pgTable = { schema: 'public', name: 'users' };
const myTable = { schema: 'shop', name: 'orders' };
const liteTable = { schema: 'main', name: 'people' };

describe('databases', () => {
  it('creates with quoting and options', () => {
    expect(buildCreateDatabase('postgres', { name: 'my "db"' })).toBe('CREATE DATABASE "my ""db"""');
    expect(buildCreateDatabase('postgres', { name: 'app', owner: 'Owner', template: 'template0', encoding: 'UTF8' })).toBe(
      `CREATE DATABASE "app" OWNER "Owner" TEMPLATE "template0" ENCODING 'UTF8'`,
    );
    expect(buildCreateDatabase('mysql', { name: 'a`b', charset: 'utf8mb4', collation: 'utf8mb4_bin' })).toBe(
      'CREATE DATABASE `a``b` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin',
    );
  });

  it('refuses unsafe option words and SQLite', () => {
    expect(() => buildCreateDatabase('mysql', { name: 'a', charset: 'utf8; DROP' })).toThrow(/Invalid character set/);
    expect(() => buildCreateDatabase('postgres', { name: 'a', encoding: "UTF8'" })).toThrow(/Invalid encoding/);
    expect(() => buildCreateDatabase('sqlite', { name: 'a' })).toThrow(UnsupportedError);
  });

  it('renames only on PostgreSQL', () => {
    expect(buildRenameDatabase('postgres', 'old', 'new')).toBe('ALTER DATABASE "old" RENAME TO "new"');
    expect(() => buildRenameDatabase('mysql', 'a', 'b')).toThrow(/cannot rename/);
    expect(() => buildRenameDatabase('sqlite', 'a', 'b')).toThrow(UnsupportedError);
  });

  it('drops with FORCE and IF EXISTS', () => {
    expect(buildDropDatabase('postgres', 'app')).toBe('DROP DATABASE "app"');
    expect(buildDropDatabase('postgres', 'app', { force: true, ifExists: true })).toBe('DROP DATABASE IF EXISTS "app" WITH (FORCE)');
    expect(buildDropDatabase('mysql', 'app', { force: true })).toBe('DROP DATABASE `app`');
    expect(() => buildDropDatabase('sqlite', 'main')).toThrow(UnsupportedError);
  });
});

describe('schemas', () => {
  it('creates, renames and drops PostgreSQL schemas', () => {
    expect(buildCreateSchema('postgres', 'Sales')).toBe('CREATE SCHEMA "Sales"');
    expect(buildCreateSchema('postgres', 's', 'bob')).toBe('CREATE SCHEMA "s" AUTHORIZATION "bob"');
    expect(buildRenameSchema('postgres', 'a', 'b')).toBe('ALTER SCHEMA "a" RENAME TO "b"');
    expect(buildDropSchema('postgres', 's')).toBe('DROP SCHEMA "s" RESTRICT');
    expect(buildDropSchema('postgres', 's', { cascade: true, ifExists: true })).toBe('DROP SCHEMA IF EXISTS "s" CASCADE');
  });

  it('refuses schemas on MySQL and SQLite', () => {
    expect(() => buildCreateSchema('mysql', 's')).toThrow(/schema is a database/);
    expect(() => buildDropSchema('sqlite', 's')).toThrow(UnsupportedError);
  });
});

describe('relations', () => {
  it('renames per dialect', () => {
    expect(buildRenameRelation('postgres', 'table', pgTable, 'people')).toBe('ALTER TABLE "public"."users" RENAME TO "people"');
    expect(buildRenameRelation('postgres', 'materializedView', pgTable, 'v')).toBe('ALTER MATERIALIZED VIEW "public"."users" RENAME TO "v"');
    expect(buildRenameRelation('postgres', 'foreignTable', pgTable, 'f')).toBe('ALTER FOREIGN TABLE "public"."users" RENAME TO "f"');
    expect(buildRenameRelation('mysql', 'view', myTable, 'o2')).toBe('RENAME TABLE `shop`.`orders` TO `shop`.`o2`');
    expect(buildRenameRelation('sqlite', 'table', liteTable, 'folk')).toBe('ALTER TABLE "people" RENAME TO "folk"');
    expect(() => buildRenameRelation('sqlite', 'view', liteTable, 'v')).toThrow(/cannot rename a view/);
  });

  it('drops with CASCADE only on PostgreSQL', () => {
    expect(buildDropRelation('postgres', 'table', pgTable, { cascade: true })).toBe('DROP TABLE "public"."users" CASCADE');
    expect(buildDropRelation('postgres', 'view', pgTable, { ifExists: true })).toBe('DROP VIEW IF EXISTS "public"."users"');
    expect(buildDropRelation('postgres', 'materializedView', pgTable)).toBe('DROP MATERIALIZED VIEW "public"."users"');
    expect(buildDropRelation('mysql', 'table', myTable, { cascade: true })).toBe('DROP TABLE `shop`.`orders`');
    expect(buildDropRelation('sqlite', 'view', liteTable)).toBe('DROP VIEW "people"');
    expect(() => buildDropRelation('mysql', 'materializedView', myTable)).toThrow(UnsupportedError);
  });

  it('truncates per dialect', () => {
    expect(buildTruncate('postgres', pgTable)).toEqual(['TRUNCATE TABLE "public"."users"']);
    expect(buildTruncate('postgres', pgTable, { restartIdentity: true, cascade: true })).toEqual(['TRUNCATE TABLE "public"."users" RESTART IDENTITY CASCADE']);
    expect(buildTruncate('mysql', myTable, { cascade: true })).toEqual(['TRUNCATE TABLE `shop`.`orders`']);
    expect(buildTruncate('sqlite', liteTable)).toEqual(['DELETE FROM "people"']);
    expect(buildTruncate('sqlite', { schema: 'main', name: "o'k" }, { resetSequence: true })).toEqual([
      `DELETE FROM "o'k"`,
      `DELETE FROM sqlite_sequence WHERE name = 'o''k'`,
    ]);
  });

  it('refreshes materialized views', () => {
    expect(buildRefreshMaterializedView('postgres', pgTable, false)).toBe('REFRESH MATERIALIZED VIEW "public"."users"');
    expect(buildRefreshMaterializedView('postgres', pgTable, true)).toBe('REFRESH MATERIALIZED VIEW CONCURRENTLY "public"."users"');
    expect(() => buildRefreshMaterializedView('mysql', myTable, false)).toThrow(UnsupportedError);
  });
});

describe('duplicate table', () => {
  it('uses LIKE … INCLUDING ALL and resyncs identity on PostgreSQL', () => {
    expect(buildDuplicateTable('postgres', pgTable, { newName: 'users_copy', withData: false })).toEqual([
      'CREATE TABLE "public"."users_copy" (LIKE "public"."users" INCLUDING ALL)',
    ]);
    const [, copy, resync] = buildDuplicateTable('postgres', pgTable, { newName: 'u2', withData: true, columns: ['id', 'name'], identityColumns: ['id'] });
    expect(copy).toBe('INSERT INTO "public"."u2" ("id", "name") OVERRIDING SYSTEM VALUE SELECT "id", "name" FROM "public"."users"');
    expect(resync).toBe(buildPgResyncIdentity({ schema: 'public', name: 'u2' }, 'id'));
    expect(resync).toBe(`SELECT setval(pg_get_serial_sequence('"public"."u2"', 'id'), COALESCE((SELECT max("id") FROM "public"."u2"), 0) + 1, false)`);
  });

  it('uses CREATE TABLE … LIKE on MySQL', () => {
    expect(buildDuplicateTable('mysql', myTable, { newName: 'o2', withData: true, columns: ['id'] })).toEqual([
      'CREATE TABLE `shop`.`o2` LIKE `shop`.`orders`',
      'INSERT INTO `shop`.`o2` (`id`) SELECT `id` FROM `shop`.`orders`',
    ]);
  });

  it('renames the original CREATE statement on SQLite', () => {
    const createSql = 'CREATE TABLE "people" (id INTEGER PRIMARY KEY, name TEXT NOT NULL)';
    expect(buildDuplicateTable('sqlite', liteTable, { newName: 'people copy', withData: false, createSql })).toEqual([
      'CREATE TABLE "people copy" (id INTEGER PRIMARY KEY, name TEXT NOT NULL)',
    ]);
  });

  it('refuses to copy rows without columns', () => {
    expect(() => buildDuplicateTable('mysql', myTable, { newName: 'x', withData: true, columns: [] })).toThrow(/no columns/);
  });
});

describe('renameCreateTable', () => {
  const cases: [string, string][] = [
    ['CREATE TABLE people(id int)', 'CREATE TABLE "x"(id int)'],
    ['create table if not exists "we""ird" (a)', 'CREATE TABLE "x" (a)'],
    ['CREATE TABLE main.[my table] (a)', 'CREATE TABLE "x" (a)'],
    ['CREATE TABLE `t` (a)', 'CREATE TABLE "x" (a)'],
    ['CREATE TEMP TABLE t (a)', 'CREATE TABLE "x" (a)'],
  ];
  it.each(cases)('%s', (input, expected) => {
    expect(renameCreateTable(input, '"x"')).toBe(expected);
  });
  it('refuses something that is not a CREATE TABLE', () => {
    expect(() => renameCreateTable('CREATE VIEW v AS SELECT 1', '"x"')).toThrow(/Could not read/);
  });
});

describe('columns and indexes', () => {
  it('adds columns with type, default and NOT NULL', () => {
    expect(buildAddColumn('postgres', pgTable, { name: 'Age', type: 'integer', nullable: false, defaultValue: '0' })).toBe(
      'ALTER TABLE "public"."users" ADD COLUMN "Age" integer DEFAULT 0 NOT NULL',
    );
    expect(buildAddColumn('mysql', myTable, { name: 'note', type: 'VARCHAR(255)', nullable: true, defaultValue: "'n/a'" })).toBe(
      "ALTER TABLE `shop`.`orders` ADD COLUMN `note` VARCHAR(255) DEFAULT 'n/a'",
    );
    expect(buildAddColumn('sqlite', liteTable, { name: 'x', type: 'TEXT', nullable: true, defaultValue: '  ' })).toBe('ALTER TABLE "people" ADD COLUMN "x" TEXT');
  });

  it('refuses injected types and defaults', () => {
    expect(() => buildAddColumn('postgres', pgTable, { name: 'a', type: 'int; DROP TABLE x', nullable: true })).toThrow(/";"/);
    expect(() => buildAddColumn('postgres', pgTable, { name: 'a', type: 'int', nullable: true, defaultValue: '1 -- x' })).toThrow(/comments/);
  });

  it('renames and drops columns', () => {
    expect(buildRenameColumn('mysql', myTable, 'a', 'b')).toBe('ALTER TABLE `shop`.`orders` RENAME COLUMN `a` TO `b`');
    expect(buildRenameColumn('sqlite', liteTable, 'a', 'b"c')).toBe('ALTER TABLE "people" RENAME COLUMN "a" TO "b""c"');
    expect(buildDropColumn('postgres', pgTable, 'a', { cascade: true, ifExists: true })).toBe('ALTER TABLE "public"."users" DROP COLUMN IF EXISTS "a" CASCADE');
    expect(buildDropColumn('mysql', myTable, 'a', { cascade: true })).toBe('ALTER TABLE `shop`.`orders` DROP COLUMN `a`');
  });

  it('creates indexes', () => {
    expect(buildCreateIndex('postgres', pgTable, { name: 'users_email_key', columns: ['email'], unique: true })).toBe(
      'CREATE UNIQUE INDEX "users_email_key" ON "public"."users" ("email")',
    );
    expect(buildCreateIndex('mysql', myTable, { name: 'i', columns: ['a', 'b'], unique: false })).toBe('CREATE INDEX `i` ON `shop`.`orders` (`a`, `b`)');
    expect(buildCreateIndex('sqlite', liteTable, { name: 'i', columns: ['a'], unique: false })).toBe('CREATE INDEX "i" ON "people" ("a")');
    expect(buildCreateIndex('sqlite', { schema: 'aux', name: 't' }, { name: 'i', columns: ['a'], unique: false })).toBe('CREATE INDEX "aux"."i" ON "t" ("a")');
    expect(() => buildCreateIndex('postgres', pgTable, { name: 'i', columns: [], unique: false })).toThrow(/at least one/);
  });
});

describe('other objects', () => {
  const obj = (kind: LeafObject['kind'], extra: Partial<LeafObject> = {}): LeafObject => ({ kind, schema: 'public', name: 'o', table: 'users', ...extra });

  it('drops PostgreSQL objects', () => {
    expect(buildDropObject('postgres', obj('index'), { cascade: true })).toBe('DROP INDEX "public"."o" CASCADE');
    expect(buildDropObject('postgres', obj('constraint'))).toBe('ALTER TABLE "public"."users" DROP CONSTRAINT "o"');
    expect(buildDropObject('postgres', obj('foreignKey'), { ifExists: true })).toBe('ALTER TABLE "public"."users" DROP CONSTRAINT IF EXISTS "o"');
    expect(buildDropObject('postgres', obj('trigger'))).toBe('DROP TRIGGER "o" ON "public"."users"');
    expect(buildDropObject('postgres', obj('sequence'))).toBe('DROP SEQUENCE "public"."o"');
    expect(buildDropObject('postgres', obj('type'))).toBe('DROP TYPE "public"."o"');
    expect(buildDropObject('postgres', obj('type', { isDomain: true }))).toBe('DROP DOMAIN "public"."o"');
    expect(buildDropObject('postgres', obj('routine', { signature: '(a integer, b text)', routineKind: 'function' }))).toBe('DROP FUNCTION "public"."o"(a integer, b text)');
    expect(buildDropObject('postgres', obj('routine', { signature: '()', routineKind: 'procedure' }))).toBe('DROP PROCEDURE "public"."o"()');
    expect(buildDropObject('postgres', obj('routine', { routineKind: 'aggregate' }))).toBe('DROP AGGREGATE "public"."o"');
  });

  it('renames PostgreSQL objects', () => {
    expect(buildRenameObject('postgres', obj('index'), 'n')).toBe('ALTER INDEX "public"."o" RENAME TO "n"');
    expect(buildRenameObject('postgres', obj('sequence'), 'n')).toBe('ALTER SEQUENCE "public"."o" RENAME TO "n"');
    expect(buildRenameObject('postgres', obj('type', { isDomain: true }), 'n')).toBe('ALTER DOMAIN "public"."o" RENAME TO "n"');
    expect(buildRenameObject('postgres', obj('routine', { signature: '(x int)' }), 'n')).toBe('ALTER FUNCTION "public"."o"(x int) RENAME TO "n"');
    expect(buildRenameObject('postgres', obj('trigger'), 'n')).toBe('ALTER TRIGGER "o" ON "public"."users" RENAME TO "n"');
    expect(buildRenameObject('postgres', obj('constraint'), 'n')).toBe('ALTER TABLE "public"."users" RENAME CONSTRAINT "o" TO "n"');
  });

  it('handles MySQL objects', () => {
    const my = (kind: LeafObject['kind'], extra: Partial<LeafObject> = {}): LeafObject => ({ kind, schema: 'shop', name: 'o', table: 'orders', ...extra });
    expect(buildDropObject('mysql', my('index'))).toBe('DROP INDEX `o` ON `shop`.`orders`');
    expect(buildDropObject('mysql', my('index', { name: 'PRIMARY' }))).toBe('ALTER TABLE `shop`.`orders` DROP PRIMARY KEY');
    expect(buildDropObject('mysql', my('foreignKey'))).toBe('ALTER TABLE `shop`.`orders` DROP FOREIGN KEY `o`');
    expect(buildDropObject('mysql', my('constraint'))).toBe('ALTER TABLE `shop`.`orders` DROP CONSTRAINT `o`');
    expect(buildDropObject('mysql', my('trigger'))).toBe('DROP TRIGGER `shop`.`o`');
    expect(buildDropObject('mysql', my('routine', { routineKind: 'procedure' }))).toBe('DROP PROCEDURE `shop`.`o`');
    expect(buildRenameObject('mysql', my('index'), 'n')).toBe('ALTER TABLE `shop`.`orders` RENAME INDEX `o` TO `n`');
    expect(() => buildRenameObject('mysql', my('trigger'), 'n')).toThrow(UnsupportedError);
    expect(() => buildDropObject('mysql', my('type'))).toThrow(UnsupportedError);
  });

  it('handles SQLite objects', () => {
    const lite = (kind: LeafObject['kind']): LeafObject => ({ kind, schema: 'main', name: 'o', table: 'people' });
    expect(buildDropObject('sqlite', lite('index'))).toBe('DROP INDEX "o"');
    expect(buildDropObject('sqlite', lite('trigger'), { ifExists: true })).toBe('DROP TRIGGER IF EXISTS "o"');
    expect(() => buildDropObject('sqlite', lite('foreignKey'))).toThrow(/recreating the table/);
    expect(canRenameObject('sqlite', 'index')).toBe(false);
    expect(canDropObject('sqlite', 'constraint')).toBe(false);
    expect(canDropObject('postgres', 'type')).toBe(true);
  });
});

describe('newTableTemplate', () => {
  it('uses identity, AUTO_INCREMENT and INTEGER PRIMARY KEY', () => {
    expect(newTableTemplate('postgres', { schema: 'app', name: 'Things' })).toContain('CREATE TABLE "app"."Things" (\n  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY');
    expect(newTableTemplate('mysql', { schema: 'shop', name: 't' })).toMatch(/AUTO_INCREMENT PRIMARY KEY[\s\S]*ENGINE=InnoDB/);
    const lite = newTableTemplate('sqlite', { schema: 'main', name: 't' });
    expect(lite).toContain('CREATE TABLE "t" (\n  id INTEGER PRIMARY KEY');
    expect(lite).toMatch(/^-- New table t\./);
  });
});
