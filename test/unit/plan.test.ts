import { describe, expect, it } from 'vitest';
import { decideExplain } from '../../src/features/plan/analyzeSafety';
import { buildPlan, cleanStatement, explainVariants, isExplainStatement } from '../../src/features/plan/explainSql';
import { computeMetrics, isMisestimated } from '../../src/features/plan/metrics';
import { parseMysqlJsonPlan } from '../../src/features/plan/mysqlJsonPlan';
import { parseMysqlTreePlan } from '../../src/features/plan/mysqlTreePlan';
import { finalize } from '../../src/features/plan/planTree';
import { parsePostgresPlan } from '../../src/features/plan/postgresPlan';
import { parseSqlitePlan } from '../../src/features/plan/sqlitePlan';
import type { QueryResult } from '../../src/shared/types';

const PG_ANALYZED = JSON.stringify([
  {
    Plan: {
      'Node Type': 'Hash Join', 'Join Type': 'Left', 'Startup Cost': 1, 'Total Cost': 100, 'Plan Rows': 10, 'Plan Width': 8,
      'Actual Startup Time': 0.1, 'Actual Total Time': 10, 'Actual Rows': 500, 'Actual Loops': 1, 'Hash Cond': '(a.id = b.a_id)',
      'Shared Hit Blocks': 0, 'Shared Read Blocks': 4,
      Plans: [
        { 'Node Type': 'Seq Scan', 'Relation Name': 'orders', Schema: 'public', Alias: 'a', 'Total Cost': 40, 'Plan Rows': 1000, 'Actual Total Time': 2, 'Actual Rows': 1000, 'Actual Loops': 1, 'Parallel Aware': false },
        { 'Node Type': 'Hash', 'Total Cost': 30, 'Plan Rows': 5, 'Actual Total Time': 7, 'Actual Rows': 5, 'Actual Loops': 1,
          Plans: [{ 'Node Type': 'Index Scan', 'Relation Name': 'items', Schema: 'public', Alias: 'items', 'Index Name': 'items_pkey', 'Total Cost': 20, 'Plan Rows': 5, 'Actual Total Time': 6, 'Actual Rows': 5, 'Actual Loops': 1 }] },
      ],
    },
    'Planning Time': 0.5,
    'Execution Time': 10.5,
    Triggers: [{ 'Trigger Name': 'audit', Time: 1.2, Calls: 3 }],
  },
]);

function result(columns: string[], rows: (string | number | null)[][]): QueryResult {
  return { sql: '', columns, rows, affectedRows: null, truncated: false, durationMs: 1 };
}

describe('PostgreSQL plans', () => {
  it('normalizes node fields, joins and relations', () => {
    const { root, planningTimeMs, executionTimeMs } = parsePostgresPlan(PG_ANALYZED);
    const node = finalize(root);
    expect(node.operation).toBe('Hash Left Join');
    expect(node.estimatedRows).toBe(10);
    expect(node.actualRows).toBe(500);
    expect(node.details).toContainEqual({ key: 'Hash Cond', value: '(a.id = b.a_id)' });
    expect(node.details).toContainEqual({ key: 'Shared Read Blocks', value: '4' });
    // Zero buffer counters are noise.
    expect(node.details.find((d) => d.key === 'Shared Hit Blocks')).toBeUndefined();
    expect(node.details).toContainEqual({ key: 'Trigger audit', value: '1.2 ms, 3 call(s)' });
    expect(node.children[0]).toMatchObject({ id: '0.0', operation: 'Seq Scan', relation: 'public.orders a' });
    expect(node.children[1].children[0]).toMatchObject({ id: '0.1.0', relation: 'public.items', index: 'items_pkey' });
    expect(planningTimeMs).toBe(0.5);
    expect(executionTimeMs).toBe(10.5);
  });

  it('names aggregate strategies and parallel nodes', () => {
    const raw = JSON.stringify([{ Plan: { 'Node Type': 'Aggregate', Strategy: 'Hashed', 'Partial Mode': 'Simple', Plans: [{ 'Node Type': 'Seq Scan', 'Parallel Aware': true, 'Relation Name': 't' }] } }]);
    const node = finalize(parsePostgresPlan(raw).root);
    expect(node.operation).toBe('HashAggregate');
    expect(node.children[0].operation).toBe('Parallel Seq Scan');
  });

  it('marks never-executed nodes', () => {
    const raw = JSON.stringify([{ Plan: { 'Node Type': 'Seq Scan', 'Actual Loops': 0, 'Actual Rows': 0, 'Actual Total Time': 0 } }]);
    expect(finalize(parsePostgresPlan(raw).root).details[0]).toEqual({ key: 'Note', value: 'Never executed' });
  });

  it('rejects other shapes', () => {
    expect(() => parsePostgresPlan('[{"x":1}]')).toThrow(/unexpected shape/);
  });
});

describe('plan metrics', () => {
  it('computes self time, shares, the hottest node and misestimates', () => {
    const root = finalize(parsePostgresPlan(PG_ANALYZED).root);
    const { metrics, hottestId } = computeMetrics(root, 10.5);
    expect(metrics['0'].selfTimeMs).toBeCloseTo(1); // 10 - 2 - 7
    expect(metrics['0.1.0'].selfTimeMs).toBeCloseTo(6);
    expect(metrics['0.1'].selfTimeMs).toBeCloseTo(1);
    expect(hottestId).toBe('0.1.0');
    expect(metrics['0.1.0'].share).toBeCloseTo(6 / 10.5);
    expect(metrics['0'].misestimate).toBe(50);
    expect(metrics['0'].misestimateDirection).toBe('under');
    expect(isMisestimated(metrics['0'])).toBe(true);
    expect(isMisestimated(metrics['0.0'])).toBe(false);
  });

  it('uses self cost when the plan was not analyzed', () => {
    const raw = JSON.stringify([{ Plan: { 'Node Type': 'Sort', 'Total Cost': 100, 'Plan Rows': 1, Plans: [{ 'Node Type': 'Seq Scan', 'Total Cost': 30, 'Plan Rows': 1 }] } }]);
    const { metrics, hottestId } = computeMetrics(finalize(parsePostgresPlan(raw).root), null);
    expect(metrics['0'].selfCost).toBe(70);
    expect(metrics['0'].share).toBeCloseTo(0.7);
    expect(metrics['0'].misestimate).toBeNull();
    expect(hottestId).toBe('0');
  });

  it('flags overestimates and multiplies time by loops', () => {
    const root = finalize({ operation: 'Nested Loop', actualTimeMs: 10, loops: 1, children: [{ operation: 'Index Scan', actualTimeMs: 0.5, loops: 10, estimatedRows: 100, actualRows: 1 }] });
    const { metrics } = computeMetrics(root, null);
    expect(metrics['0.0'].selfTimeMs).toBe(5);
    expect(metrics['0'].selfTimeMs).toBe(5);
    expect(metrics['0.0'].misestimate).toBe(100);
    expect(metrics['0.0'].misestimateDirection).toBe('over');
  });

  it('has no hottest node when nothing is measured', () => {
    expect(computeMetrics(finalize({ operation: 'Query plan', children: [{ operation: 'SCAN t' }] }), null).hottestId).toBeNull();
  });
});

describe('MySQL JSON plans', () => {
  const v1 = JSON.stringify({
    query_block: {
      select_id: 1,
      cost_info: { query_cost: '12.50' },
      ordering_operation: {
        using_filesort: true,
        nested_loop: [
          { table: { table_name: 'a', access_type: 'ALL', rows_examined_per_scan: 100, rows_produced_per_join: 100, filtered: '100.00', cost_info: { read_cost: '1.00', eval_cost: '10.00', prefix_cost: '11.00' }, attached_condition: '(a.x > 1)' } },
          { table: { table_name: 'b', access_type: 'eq_ref', key: 'PRIMARY', rows_produced_per_join: 1, cost_info: { read_cost: '0.25', eval_cost: '0.10' }, possible_keys: ['PRIMARY'] } },
        ],
      },
    },
  });

  it('walks version 1 into operations and tables', () => {
    const root = finalize(parseMysqlJsonPlan(v1));
    expect(root.operation).toBe('Query block');
    expect(root.estimatedCost).toBe(12.5);
    expect(root.details).toContainEqual({ key: 'select_id', value: '1' });
    const sort = root.children[0];
    expect(sort.operation).toBe('Sort');
    const loop = sort.children[0];
    expect(loop.operation).toBe('Nested loop join');
    expect(loop.children.map((c) => [c.operation, c.relation, c.index, c.estimatedRows])).toEqual([
      ['Full table scan', 'a', null, 100],
      ['Unique index lookup', 'b', 'PRIMARY', 1],
    ]);
    expect(loop.children[0].estimatedCost).toBe(11);
    expect(loop.children[0].details).toContainEqual({ key: 'attached_condition', value: '(a.x > 1)' });
    expect(loop.children[1].details).toContainEqual({ key: 'possible_keys', value: 'PRIMARY' });
  });

  it('reads MariaDB ANALYZE figures', () => {
    const raw = JSON.stringify({ query_block: { select_id: 1, r_loops: 1, table: { table_name: 't', access_type: 'ALL', rows: 10, r_rows: 200, r_loops: 2, r_total_time_ms: 4 } } });
    const table = finalize(parseMysqlJsonPlan(raw)).children[0];
    expect(table).toMatchObject({ relation: 't', estimatedRows: 10, actualRows: 200, loops: 2, actualTimeMs: 2 });
  });

  it('reads version 2 iterator trees', () => {
    const raw = JSON.stringify({
      query: 'select …',
      query_plan: { operation: 'Filter: (t.x > 1)', estimated_rows: 3, estimated_total_cost: 1.5, condition: '(t.x > 1)', inputs: [{ operation: 'Table scan on t', table_name: 't', access_type: 'table', estimated_rows: 10, estimated_total_cost: 1 }] },
    });
    const root = finalize(parseMysqlJsonPlan(raw));
    expect(root).toMatchObject({ operation: 'Filter: (t.x > 1)', estimatedRows: 3, estimatedCost: 1.5 });
    expect(root.children[0]).toMatchObject({ operation: 'Table scan on t', relation: 't', estimatedRows: 10 });
  });
});

describe('MySQL tree plans', () => {
  const tree = [
    '-> Sort: `sum(v)`  (actual time=0.0595..0.0597 rows=2 loops=1)',
    '    -> Table scan on <temporary>  (actual time=0.0491..0.0493 rows=2 loops=1)',
    '        -> Aggregate using temporary table  (actual time=0.0485..0.0485 rows=2 loops=1)',
    '            -> Filter: (a.v > 1)  (cost=0.55 rows=1) (actual time=0.0205..0.0223 rows=2 loops=1)',
    '                -> Table scan on a  (cost=0.55 rows=3) (actual time=0.00583..0.00792 rows=3 loops=1)',
    '    -> Index lookup on b using idx_g (g=a.g)  (cost=0.3 rows=1) (never executed)',
    '',
  ].join('\n');

  it('builds the tree from indentation', () => {
    const root = finalize(parseMysqlTreePlan(tree));
    expect(root.operation).toBe('Sort');
    expect(root.details).toContainEqual({ key: 'Condition', value: '`sum(v)`' });
    expect(root).toMatchObject({ actualRows: 2, actualTimeMs: 0.0597, loops: 1, estimatedRows: null });
    expect(root.children).toHaveLength(2);
    const filter = root.children[0].children[0].children[0];
    expect(filter).toMatchObject({ operation: 'Filter', estimatedCost: 0.55, estimatedRows: 1, actualRows: 2 });
    expect(filter.children[0]).toMatchObject({ operation: 'Table scan on a', relation: 'a', estimatedRows: 3, actualRows: 3 });
    expect(root.children[1]).toMatchObject({ relation: 'b', index: 'idx_g', loops: 0, actualRows: 0 });
    expect(root.children[1].details[0]).toEqual({ key: 'Note', value: 'Never executed' });
  });

  it('parses estimate-only FORMAT=TREE output', () => {
    const root = finalize(parseMysqlTreePlan('-> Table scan on t  (cost=1.25 rows=10)\n'));
    expect(root).toMatchObject({ operation: 'Table scan on t', estimatedCost: 1.25, estimatedRows: 10, actualRows: null });
  });

  it('rejects text without operations', () => {
    expect(() => parseMysqlTreePlan('nothing here')).toThrow(/unexpected shape/);
  });
});

describe('SQLite plans', () => {
  it('builds a tree from id/parent rows', () => {
    const root = finalize(
      parseSqlitePlan(
        ['id', 'parent', 'notused', 'detail'],
        [
          [2, 0, 0, 'SCAN orders AS o'],
          [5, 0, 0, 'SEARCH items USING INDEX items_order (order_id=?)'],
          [7, 0, 0, 'CORRELATED SCALAR SUBQUERY 1'],
          [9, 7, 0, 'SEARCH t USING INTEGER PRIMARY KEY (rowid=?)'],
        ],
      ),
    );
    expect(root.operation).toBe('Query plan');
    expect(root.children.map((c) => [c.relation, c.index])).toEqual([
      ['orders o', null],
      ['items', 'items_order'],
      [null, null],
    ]);
    expect(root.children[2].children[0]).toMatchObject({ relation: 't', index: 'INTEGER PRIMARY KEY' });
  });

  it('needs the plan columns', () => {
    expect(() => parseSqlitePlan(['a'], [])).toThrow(/id, parent and detail/);
  });
});

describe('EXPLAIN statements', () => {
  it('builds the forms per dialect', () => {
    expect(explainVariants('postgres', 'SELECT 1', true)[0].sql).toBe('EXPLAIN (FORMAT JSON, ANALYZE, BUFFERS) SELECT 1');
    expect(explainVariants('postgres', 'SELECT 1', false)[0].sql).toBe('EXPLAIN (FORMAT JSON) SELECT 1');
    expect(explainVariants('mysql', 'SELECT 1', false).map((v) => v.sql)).toEqual(['EXPLAIN FORMAT=JSON SELECT 1', 'EXPLAIN FORMAT=TREE SELECT 1']);
    expect(explainVariants('mysql', 'SELECT 1', true).map((v) => v.format)).toEqual(['mysqlTree', 'mysqlJson']);
    expect(explainVariants('sqlite', 'SELECT 1', true)).toEqual([{ sql: 'EXPLAIN QUERY PLAN SELECT 1', format: 'sqliteRows', analyzed: false }]);
  });

  it('cleans and recognizes statements', () => {
    expect(cleanStatement('  SELECT 1 ;  \n')).toBe('SELECT 1');
    expect(isExplainStatement('/* x */ explain select 1', 'postgres')).toBe(true);
    expect(isExplainStatement('ANALYZE FORMAT=JSON select 1', 'mysql')).toBe(true);
    expect(isExplainStatement("select 'explain'", 'postgres')).toBe(false);
  });

  it('builds a full plan with metrics and raw text', () => {
    const variant = explainVariants('postgres', 'SELECT 1', true)[0];
    const plan = buildPlan('postgres', 'SELECT 1', variant, result(['QUERY PLAN'], [[PG_ANALYZED]]), ['note']);
    expect(plan).toMatchObject({ analyzed: true, rawFormat: 'json', hottestId: '0.1.0', executionTimeMs: 10.5, notes: ['note'] });
    expect(plan.raw).toBe(PG_ANALYZED);
    const sqlite = buildPlan('sqlite', 'SELECT 1', explainVariants('sqlite', 'SELECT 1', false)[0], result(['id', 'parent', 'notused', 'detail'], [[2, 0, 0, 'SCAN t']]));
    expect(sqlite.raw).toBe('id\tparent\tnotused\tdetail\n2\t0\t0\tSCAN t');
    expect(() => buildPlan('sqlite', 'x', explainVariants('sqlite', 'x', false)[0], result(['id', 'parent', 'notused', 'detail'], []))).toThrow(/no plan/);
  });
});

describe('EXPLAIN ANALYZE safety', () => {
  const target = { dialect: 'postgres' as const, name: 'db', readOnly: false, environment: 'none' as const };

  it('runs plain EXPLAIN anywhere', () => {
    expect(decideExplain({ ...target, readOnly: true, environment: 'production' }, 'DELETE FROM t', false)).toMatchObject({ kind: 'run', rollback: false, confirm: null });
  });

  it('runs read-only statements directly, asking on production', () => {
    expect(decideExplain(target, 'SELECT 1', true)).toMatchObject({ kind: 'run', rollback: false, confirm: null });
    expect(decideExplain({ ...target, environment: 'production' }, 'SELECT 1', true)).toMatchObject({ kind: 'run', rollback: false, confirm: { title: expect.stringContaining('PRODUCTION') } });
  });

  it('rolls back writes on PostgreSQL after asking', () => {
    const decision = decideExplain(target, 'UPDATE t SET x = 1', true);
    expect(decision).toMatchObject({ kind: 'run', rollback: true });
    expect(decision.kind === 'run' && decision.confirm).toBeTruthy();
  });

  it('refuses writes on MySQL and read-only connections', () => {
    expect(decideExplain({ ...target, dialect: 'mysql' }, 'DELETE FROM t', true).kind).toBe('refuse');
    expect(decideExplain({ ...target, readOnly: true }, 'DELETE FROM t', true).kind).toBe('refuse');
    expect(decideExplain({ ...target, dialect: 'mysql' }, 'SELECT 1', true).kind).toBe('run');
  });

  it('explains SQLite statements without running them', () => {
    expect(decideExplain({ ...target, dialect: 'sqlite' }, 'DELETE FROM t', true)).toMatchObject({ kind: 'run', rollback: false, notes: [expect.stringContaining('SQLite')] });
  });
});
