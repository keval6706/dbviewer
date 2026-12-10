/**
 * "Referenced by": finding foreign keys that point at a table, counting and filtering referencing rows.
 * Start the containers first:  docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MysqlAdapter } from '../../src/adapters/mysql';
import { PostgresAdapter } from '../../src/adapters/postgres';
import { SqliteAdapter } from '../../src/adapters/sqlite';
import type { DatabaseAdapter } from '../../src/adapters/types';
import { REFERENCE_COUNT_TIMEOUT_MS, buildReferenceCount, referencingRowsQuery } from '../../src/features/relationships/referenceQueries';
import { findReferencingKeys } from '../../src/features/relationships/referencingKeys';
import { buildCount } from '../../src/sql/dialect';
import { buildFilterWhere } from '../../src/sql/filters';
import { MY, PG } from './targets';

const opts = { maxRows: 100 };
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');

function sqliteFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'ds-rel-')), 'r.db');
  writeFileSync(file, '');
  return file;
}

const SQLITE_FILE = sqliteFile();
const cases: { name: string; create: () => DatabaseAdapter; schema: string }[] = [
  { name: 'PostgreSQL', create: () => new PostgresAdapter({ ...PG }), schema: 'public' },
  { name: 'MySQL', create: () => new MysqlAdapter({ ...MY }), schema: 'ds_test' },
  { name: 'SQLite', create: () => new SqliteAdapter({ filePath: SQLITE_FILE, wasmPath }), schema: 'main' },
];

// Children first so DROP order respects the foreign keys.
const DROP = ['ds_grid_items', 'ds_grid_notes', 'ds_grid_orders'];

const CREATE = [
  'CREATE TABLE ds_grid_orders (id INTEGER NOT NULL, region VARCHAR(10) NOT NULL, PRIMARY KEY (id, region))',
  `CREATE TABLE ds_grid_items (id INTEGER PRIMARY KEY, order_id INTEGER, order_region VARCHAR(10),
     CONSTRAINT fk_grid_items_order FOREIGN KEY (order_id, order_region) REFERENCES ds_grid_orders (id, region))`,
  `CREATE TABLE ds_grid_notes (id INTEGER PRIMARY KEY, oid INTEGER, oreg VARCHAR(10),
     CONSTRAINT fk_grid_notes_order FOREIGN KEY (oid, oreg) REFERENCES ds_grid_orders (id, region))`,
  "INSERT INTO ds_grid_orders VALUES (1, 'eu'), (2, 'us')",
  "INSERT INTO ds_grid_items VALUES (10, 1, 'eu'), (11, 1, 'eu'), (12, 2, 'us'), (13, NULL, NULL)",
  "INSERT INTO ds_grid_notes VALUES (20, 2, 'us')",
];

for (const c of cases) {
  describe(`${c.name} referenced by`, () => {
    const adapter = c.create();
    const parent = { schema: c.schema, name: 'ds_grid_orders' };

    beforeAll(async () => {
      await adapter.connect();
      for (const t of DROP) await adapter.query(`DROP TABLE IF EXISTS ${t}`, [], opts);
      for (const sql of CREATE) await adapter.query(sql, [], opts);
    });

    afterAll(async () => {
      for (const t of DROP) await adapter.query(`DROP TABLE IF EXISTS ${t}`, [], opts).catch(() => undefined);
      await adapter.close();
    });

    it('finds composite keys of every referencing table, in column order', async () => {
      const keys = await findReferencingKeys(adapter, parent);
      const mine = keys.filter((k) => k.table.startsWith('ds_grid_'));
      expect(mine.map((k) => ({ schema: k.schema, table: k.table, columns: k.columns, refColumns: k.refColumns }))).toEqual([
        { schema: c.schema, table: 'ds_grid_items', columns: ['order_id', 'order_region'], refColumns: ['id', 'region'] },
        { schema: c.schema, table: 'ds_grid_notes', columns: ['oid', 'oreg'], refColumns: ['id', 'region'] },
      ]);
    });

    it('returns nothing for a table nobody references', async () => {
      expect(await findReferencingKeys(adapter, { schema: c.schema, name: 'ds_grid_items' })).toEqual([]);
    });

    it('counts and filters the rows referencing one parent row', async () => {
      const [items] = (await findReferencingKeys(adapter, parent)).filter((k) => k.table === 'ds_grid_items');
      const statement = buildReferenceCount(adapter.dialect, items, [1, 'eu']);
      expect(statement).not.toBeNull();
      const counted = await adapter.query(statement!.sql, statement!.params, { maxRows: 1, timeoutMs: REFERENCE_COUNT_TIMEOUT_MS });
      expect(Number(counted.rows[0][0])).toBe(2);

      const child = { schema: items.schema, name: items.table };
      const columns = await adapter.listColumns(child);
      const where = buildFilterWhere(adapter.dialect, columns, referencingRowsQuery(items, [2, 'us']));
      const filtered = await adapter.query(buildCount(adapter.dialect, child, where.text), where.params, opts);
      expect(Number(filtered.rows[0][0])).toBe(1);
    });
  });
}
