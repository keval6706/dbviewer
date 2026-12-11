/**
 * Saving NULL and DEFAULT from the table editor (Set NULL / Set DEFAULT / duplicated rows), and the
 * generated-column flag the editor uses to leave computed columns alone.
 * Needs the containers from docker-compose.test.yml.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { buildEditStatements } from '../../src/sql/dialect';
import type { TableRef } from '../../src/shared/types';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };

interface Setup {
  readonly name: string;
  readonly create: () => DatabaseAdapter;
  readonly schema: string;
  readonly ddl: string;
}

const setups: readonly Setup[] = [
  {
    name: 'PostgreSQL',
    create: () => new PostgresAdapter(PG),
    schema: 'public',
    ddl: `CREATE TABLE ds_defaults (
      id serial PRIMARY KEY, name text NOT NULL, score integer DEFAULT 7, note text,
      doubled integer GENERATED ALWAYS AS (score * 2) STORED)`,
  },
  {
    name: 'MySQL',
    create: () => new MysqlAdapter(MY),
    schema: 'ds_test',
    ddl: `CREATE TABLE ds_defaults (
      id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(50) NOT NULL, score INT DEFAULT 7, note VARCHAR(50) NULL,
      doubled INT GENERATED ALWAYS AS (score * 2) STORED)`,
  },
];

for (const setup of setups) {
  describe(`${setup.name}: NULL and DEFAULT edits`, () => {
    let adapter: DatabaseAdapter;
    const table: TableRef = { schema: setup.schema, name: 'ds_defaults' };
    const rows = async () =>
      (await adapter.query('SELECT id, name, score, note, doubled FROM ds_defaults ORDER BY id', [], opts)).rows.map((r) =>
        r.map((v) => (v === null ? null : String(v))),
      );

    beforeAll(async () => {
      adapter = setup.create();
      await adapter.connect();
      await adapter.query('DROP TABLE IF EXISTS ds_defaults', [], opts);
      await adapter.query(setup.ddl, [], opts);
    });

    afterAll(async () => {
      await adapter?.query('DROP TABLE IF EXISTS ds_defaults', [], opts).catch(() => undefined);
      await adapter?.close();
    });

    it('reports generated and auto-increment columns', async () => {
      const columns = await adapter.listColumns(table);
      expect(columns.find((c) => c.name === 'doubled')?.generated).toBe(true);
      expect(columns.find((c) => c.name === 'score')?.generated).toBeUndefined();
      expect(columns.find((c) => c.name === 'id')?.defaultValue).toMatch(/nextval|auto_increment/i);
    });

    it('inserts duplicated rows with key and generated columns left to the database', async () => {
      await adapter.executeInTransaction(
        buildEditStatements(adapter.dialect, table, [
          { kind: 'insert', values: { name: 'Ann', score: 3, note: 'x' } },
          { kind: 'insert', values: { name: 'Ann', score: 3, note: 'x' } },
        ]),
      );
      expect(await rows()).toEqual([
        ['1', 'Ann', '3', 'x', '6'],
        ['2', 'Ann', '3', 'x', '6'],
      ]);
    });

    it('sets cells to NULL and to the column DEFAULT in one update', async () => {
      await adapter.executeInTransaction(
        buildEditStatements(adapter.dialect, table, [
          { kind: 'update', key: { id: 1 }, changes: { note: null }, defaults: ['score'], expected: { note: 'x', score: 3 } },
          { kind: 'update', key: { id: 2 }, changes: {}, defaults: ['score'] },
        ]),
      );
      expect(await rows()).toEqual([
        ['1', 'Ann', '7', null, '14'],
        ['2', 'Ann', '7', 'x', '14'],
      ]);
    });

    it('detects a concurrent change of a cell set to DEFAULT', async () => {
      const statements = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: {}, defaults: ['score'], expected: { score: 99 } },
      ]);
      await expect(adapter.executeInTransaction(statements)).rejects.toThrow(/changed or deleted/);
    });
  });
}
