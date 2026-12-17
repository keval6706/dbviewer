import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { buildEditStatements, buildSelectPage } from '../../src/sql/dialect';
import type { TableRef } from '../../src/shared/types';

export interface ContractSetup {
  readonly name: string;
  readonly create: () => Promise<DatabaseAdapter>;
  readonly schema: string;
  /** DDL that creates table `ds_people(id PK, name text not null, score int null)` and view `ds_people_view`. */
  readonly ddl: readonly string[];
  readonly teardown?: readonly string[];
}

const opts = { maxRows: 1000 };

/** The same behaviour checks run against every database adapter. */
export function runAdapterContract(setup: ContractSetup): void {
  describe(`${setup.name} adapter`, () => {
    let adapter: DatabaseAdapter;
    const table: TableRef = { schema: setup.schema, name: 'ds_people' };

    beforeAll(async () => {
      adapter = await setup.create();
      await adapter.connect();
      for (const sql of setup.ddl) {
        await adapter.query(sql, [], opts);
      }
    });

    afterAll(async () => {
      for (const sql of setup.teardown ?? []) {
        await adapter.query(sql, [], opts).catch(() => undefined);
      }
      await adapter?.close();
    });

    it('lists the schema, table, view and columns', async () => {
      expect(await adapter.listSchemas()).toContain(setup.schema);
      const tables = await adapter.listTables(setup.schema);
      expect(tables).toContainEqual({ schema: setup.schema, name: 'ds_people', kind: 'table' });
      expect(tables).toContainEqual({ schema: setup.schema, name: 'ds_people_view', kind: 'view' });

      const columns = await adapter.listColumns(table);
      expect(columns.map((c) => c.name)).toEqual(['id', 'name', 'score']);
      expect(columns.find((c) => c.name === 'id')?.isPrimaryKey).toBe(true);
      expect(columns.find((c) => c.name === 'name')?.nullable).toBe(false);
      expect(columns.find((c) => c.name === 'score')?.nullable).toBe(true);
    });

    it('reports itself alive until closed', async () => {
      expect(adapter.isAlive()).toBe(true);
    });

    it('applies generated inserts, updates and deletes in one transaction', async () => {
      const inserted = await adapter.executeInTransaction(
        buildEditStatements(adapter.dialect, table, [
          { kind: 'insert', values: { id: 1, name: "O'Brien", score: 10 } },
          { kind: 'insert', values: { id: 2, name: 'Bea', score: null } },
          { kind: 'insert', values: { id: 3, name: 'Cy', score: 30 } },
        ]),
      );
      expect(inserted).toBe(3);

      await adapter.executeInTransaction(
        buildEditStatements(adapter.dialect, table, [
          { kind: 'update', key: { id: 2 }, changes: { score: 20 } },
          { kind: 'delete', key: { id: 3 } },
        ]),
      );

      const page = await adapter.query(
        buildSelectPage(adapter.dialect, table, { limit: 10, offset: 0, orderBy: { column: 'id', descending: false } }),
        [],
        opts,
      );
      expect(page.columns).toEqual(['id', 'name', 'score']);
      expect(page.rows.map((r) => r.map((v) => (v === null ? null : String(v))))).toEqual([
        ['1', "O'Brien", '10'],
        ['2', 'Bea', '20'],
      ]);
    });

    it('rolls back every statement when one fails', async () => {
      const statements = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: { name: 'Changed' } },
        { kind: 'insert', values: { id: 1, name: 'Duplicate key' } },
      ]);
      await expect(adapter.executeInTransaction(statements)).rejects.toThrow();
      const check = await adapter.query(
        buildSelectPage(adapter.dialect, table, { limit: 1, offset: 0, orderBy: { column: 'id', descending: false } }),
        [],
        opts,
      );
      expect(check.rows[0][1]).toBe("O'Brien");
    });

    it('refuses to save edits inside a transaction the user opened, and leaves it to the user', async (context) => {
      // The SQLite adapter writes the file after every modifying statement, which ends a typed BEGIN, so a
      // transaction never stays open between runs there.
      if (adapter.dialect === 'sqlite') context.skip();
      const firstRow = buildSelectPage(adapter.dialect, table, { limit: 1, offset: 0, tiebreak: ['id'] });
      await adapter.query('BEGIN', [], opts);
      try {
        await adapter.query(`UPDATE ${setup.schema ? `${setup.schema}.` : ''}ds_people SET name = 'Uncommitted' WHERE id = 1`, [], opts);
        const edit = buildEditStatements(adapter.dialect, table, [{ kind: 'update', key: { id: 2 }, changes: { name: 'Edit' } }]);
        await expect(adapter.executeInTransaction(edit)).rejects.toThrow();
      } finally {
        await adapter.query('ROLLBACK', [], opts);
      }
      // The user's change was rolled back by the user's ROLLBACK, so nothing committed it.
      expect((await adapter.query(firstRow, [], opts)).rows[0][1]).toBe("O'Brien");
      // With the transaction closed, saving works again.
      const edit = buildEditStatements(adapter.dialect, table, [{ kind: 'update', key: { id: 2 }, changes: { name: 'Bea' } }]);
      expect(await adapter.executeInTransaction(edit)).toBe(1);
    });

    it('rolls back when an edited row no longer exists', async () => {
      const statements = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: { name: 'Should not stick' } },
        { kind: 'delete', key: { id: 999 } },
      ]);
      await expect(adapter.executeInTransaction(statements)).rejects.toThrow(/changed or deleted by someone else/);
      const check = await adapter.query(
        buildSelectPage(adapter.dialect, table, { limit: 1, offset: 0, tiebreak: ['id'] }),
        [],
        opts,
      );
      expect(check.rows[0][1]).toBe("O'Brien");
    });

    it('truncates results at maxRows and reports it', async () => {
      const result = await adapter.query(
        buildSelectPage(adapter.dialect, table, { limit: 10, offset: 0 }),
        [],
        { maxRows: 1 },
      );
      expect(result.rows).toHaveLength(1);
      expect(result.truncated).toBe(true);
    });

    it('reports affected rows for plain statements and rejects bad SQL', async () => {
      const update = buildEditStatements(adapter.dialect, table, [
        { kind: 'update', key: { id: 1 }, changes: { score: 11 } },
      ])[0];
      const result = await adapter.query(update.sql, update.params, opts);
      expect(result.affectedRows).toBe(1);
      expect(result.columns).toEqual([]);
      await expect(adapter.query('SELEC nonsense', [], opts)).rejects.toThrow();
    });
  });
}
