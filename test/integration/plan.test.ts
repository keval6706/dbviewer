/**
 * Execution plans against real databases.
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
import { buildPlan, explainVariants } from '../../src/features/plan/explainSql';
import { flatten } from '../../src/features/plan/planTree';
import type { Plan } from '../../src/shared/planProtocol';
import { MY, PG } from './targets';

const opts = { maxRows: 1000 };
const wasmPath = join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const QUERY = 'SELECT o.id, i.qty FROM ds_plan_orders o JOIN ds_plan_items i ON i.order_id = o.id WHERE o.id < 50';

function sqliteFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'ds-plan-')), 'p.db');
  writeFileSync(file, '');
  return file;
}

/** Tries each EXPLAIN form like the extension does and returns the first plan. */
async function explain(adapter: DatabaseAdapter, sql: string, analyze: boolean): Promise<Plan> {
  let first: unknown;
  for (const variant of explainVariants(adapter.dialect, sql, analyze)) {
    try {
      return buildPlan(adapter.dialect, sql, variant, await adapter.query(variant.sql, [], opts));
    } catch (error) {
      first ??= error;
    }
  }
  throw first;
}

const relations = (plan: Plan) => flatten(plan.root).map((n) => n.relation ?? '').join(' ');

const cases: { name: string; create: () => DatabaseAdapter }[] = [
  { name: 'PostgreSQL', create: () => new PostgresAdapter(PG) },
  { name: 'MySQL', create: () => new MysqlAdapter(MY) },
  { name: 'SQLite', create: () => new SqliteAdapter({ filePath: sqliteFile(), wasmPath }) },
];

for (const c of cases) {
  describe(`${c.name} execution plans`, () => {
    const adapter = c.create();

    beforeAll(async () => {
      await adapter.connect();
      await adapter.query('DROP TABLE IF EXISTS ds_plan_items', [], opts);
      await adapter.query('DROP TABLE IF EXISTS ds_plan_orders', [], opts);
      await adapter.query('CREATE TABLE ds_plan_orders (id INTEGER PRIMARY KEY, note VARCHAR(20))', [], opts);
      await adapter.query('CREATE TABLE ds_plan_items (id INTEGER PRIMARY KEY, order_id INTEGER, qty INTEGER)', [], opts);
      await adapter.query('CREATE INDEX ds_plan_items_order ON ds_plan_items (order_id)', [], opts);
      const orders = Array.from({ length: 200 }, (_, i) => `(${i + 1}, 'n${i}')`).join(', ');
      const items = Array.from({ length: 600 }, (_, i) => `(${i + 1}, ${(i % 200) + 1}, ${i})`).join(', ');
      await adapter.query(`INSERT INTO ds_plan_orders VALUES ${orders}`, [], opts);
      await adapter.query(`INSERT INTO ds_plan_items VALUES ${items}`, [], opts);
    });

    afterAll(async () => {
      await adapter.query('DROP TABLE IF EXISTS ds_plan_items', [], opts).catch(() => undefined);
      await adapter.query('DROP TABLE IF EXISTS ds_plan_orders', [], opts).catch(() => undefined);
      await adapter.close();
    });

    it('explains a join into a normalized tree', async () => {
      const plan = await explain(adapter, QUERY, false);
      expect(plan.analyzed).toBe(false);
      expect(plan.root.children.length + 1).toBeGreaterThan(1);
      expect(relations(plan)).toMatch(/ds_plan_orders|\bo\b/);
      expect(relations(plan)).toMatch(/ds_plan_items|\bi\b/);
      expect(plan.raw.length).toBeGreaterThan(0);
      if (c.name !== 'SQLite') {
        expect(plan.root.estimatedCost).not.toBeNull();
        expect(flatten(plan.root).some((n) => n.estimatedRows !== null)).toBe(true);
        expect(plan.rawFormat).toBe('json');
        expect(plan.hottestId).not.toBeNull();
      }
      expect(Object.keys(plan.metrics)).toEqual(flatten(plan.root).map((n) => n.id));
    });

    if (c.name !== 'SQLite') {
      it('analyzes a query with actual rows and times', async () => {
        const plan = await explain(adapter, QUERY, true);
        expect(plan.analyzed).toBe(true);
        const measured = flatten(plan.root).filter((n) => n.actualRows !== null);
        expect(measured.length).toBeGreaterThan(0);
        expect(measured.every((n) => n.loops !== null && n.actualTimeMs !== null)).toBe(true);
        expect(plan.hottestId).not.toBeNull();
        // 49 orders with 3 items each come out of the top of the plan.
        expect(plan.root.actualRows).toBe(147);
      });
    }

    if (c.name === 'PostgreSQL') {
      it('rolls back an analyzed write', async () => {
        await adapter.query('BEGIN', [], opts);
        try {
          const plan = await explain(adapter, 'UPDATE ds_plan_items SET qty = qty + 1000 WHERE order_id = 1', true);
          expect(plan.root.operation).toBe('Update');
          expect(plan.root.children[0].actualRows).toBe(3);
        } finally {
          await adapter.query('ROLLBACK', [], opts);
        }
        const after = await adapter.query('SELECT max(qty) FROM ds_plan_items', [], opts);
        expect(Number(after.rows[0][0])).toBeLessThan(1000);
      });
    }
  });
}
