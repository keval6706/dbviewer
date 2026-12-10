/**
 * Table filters and read-only sessions against real databases.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { buildCount, buildSelectPage } from '../../src/sql/dialect';
import { buildFilterWhere } from '../../src/sql/filters';
import type { TableQuery } from '../../src/shared/protocol';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');

function sqliteFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'ds-filter-')), 'f.db');
  writeFileSync(file, '');
  return file;
}

const cases: { name: string; create: (readOnly?: boolean) => DatabaseAdapter; schema: string }[] = [
  { name: 'PostgreSQL', create: (readOnly) => new PostgresAdapter({ ...PG, readOnly }), schema: 'public' },
  { name: 'MySQL', create: (readOnly) => new MysqlAdapter({ ...MY, readOnly }), schema: 'ds_test' },
];

const SQLITE_FILE = sqliteFile();
cases.push({ name: 'SQLite', create: (readOnly) => new SqliteAdapter({ filePath: SQLITE_FILE, wasmPath, readOnly }), schema: 'main' });

for (const c of cases) {
  describe(`${c.name} filters and read-only`, () => {
    const adapter = c.create();
    const table = { schema: c.schema, name: 'ds_people_f' };

    beforeAll(async () => {
      await adapter.connect();
      await adapter.query('DROP TABLE IF EXISTS ds_people_f', [], opts);
      await adapter.query('CREATE TABLE ds_people_f (id INTEGER PRIMARY KEY, name VARCHAR(50), score INTEGER)', [], opts);
      await adapter.query(
        "INSERT INTO ds_people_f VALUES (1, 'Ann Lee', 10), (2, 'bob_smith', 20), (3, 'Cara 50%', NULL), (4, 'Dan', 40)",
        [],
        opts,
      );
    });

    afterAll(async () => {
      await adapter.query('DROP TABLE IF EXISTS ds_people_f', [], opts).catch(() => undefined);
      await adapter.close();
    });

    const run = async (query: Partial<TableQuery>) => {
      const columns = await adapter.listColumns(table);
      const where = buildFilterWhere(adapter.dialect, columns, { filters: [], search: '', where: '', ...query });
      const page = await adapter.query(
        buildSelectPage(adapter.dialect, table, { limit: 50, offset: 0, tiebreak: ['id'], where: where.text }),
        where.params,
        opts,
      );
      const count = await adapter.query(buildCount(adapter.dialect, table, where.text), where.params, opts);
      return { ids: page.rows.map((r) => Number(r[0])), total: Number(count.rows[0][0]) };
    };

    it('filters by comparison, contains, IN and NULL', async () => {
      expect(await run({ filters: [{ column: 'score', op: 'gte', value: '20' }] })).toEqual({ ids: [2, 4], total: 2 });
      expect((await run({ filters: [{ column: 'name', op: 'contains', value: 'ANN' }] })).ids).toEqual([1]);
      expect((await run({ filters: [{ column: 'id', op: 'in', value: '1,3' }] })).ids).toEqual([1, 3]);
      expect((await run({ filters: [{ column: 'score', op: 'isNull', value: '' }] })).ids).toEqual([3]);
      expect((await run({ filters: [{ column: 'name', op: 'startsWith', value: 'd' }, { column: 'score', op: 'lt', value: '100' }] })).ids).toEqual([4]);
    });

    it('treats % and _ in values literally', async () => {
      expect((await run({ filters: [{ column: 'name', op: 'contains', value: '50%' }] })).ids).toEqual([3]);
      expect((await run({ filters: [{ column: 'name', op: 'contains', value: '_' }] })).ids).toEqual([2]);
    });

    it('searches all columns and combines with a raw WHERE', async () => {
      expect((await run({ search: '40' })).ids).toEqual([4]);
      expect((await run({ search: 'a', where: 'score > 15' })).ids).toEqual([4]);
      expect((await run({ where: "name = 'Dan' -- trailing comment" })).ids).toEqual([4]);
    });

    it('a read-only session refuses writes, even hidden ones', async () => {
      const readOnly = c.create(true);
      await readOnly.connect();
      try {
        expect((await readOnly.query('SELECT COUNT(*) FROM ds_people_f', [], opts)).rows[0][0]).toBeDefined();
        await expect(readOnly.query("UPDATE ds_people_f SET name = 'x' WHERE id = 1", [], opts)).rejects.toThrow(/read.?only/i);
        await expect(readOnly.executeInTransaction([{ sql: 'DELETE FROM ds_people_f WHERE id = 1', params: [] }])).rejects.toThrow(/read.?only/i);
      } finally {
        await readOnly.close();
      }
      expect((await run({ filters: [{ column: 'id', op: 'eq', value: '1' }] })).ids).toEqual([1]);
    });
  });
}
