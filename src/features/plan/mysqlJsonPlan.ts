/**
 * Parses MySQL / MariaDB `EXPLAIN FORMAT=JSON` (and MariaDB `ANALYZE FORMAT=JSON`).
 * Version 1 of the format nests operations by key (query_block → ordering_operation →
 * nested_loop → table); version 2 (MySQL 8.3+, explain_json_format_version=2) is an
 * iterator tree of {operation, inputs}.
 */
import { isRecord, isScalarish, num, type PlanDraft, scalarDetails, str } from './planTree';

const OPERATION_LABELS: Readonly<Record<string, string>> = {
  query_block: 'Query block',
  ordering_operation: 'Sort',
  grouping_operation: 'Group',
  duplicates_removal: 'Remove duplicates',
  windowing: 'Window',
  union_result: 'Union',
  materialized_from_subquery: 'Materialize subquery',
  buffer_result: 'Buffer result',
  read_sorted_file: 'Read sorted file',
  filesort: 'Filesort',
  temporary_table: 'Temporary table',
};

const ACCESS_LABELS: Readonly<Record<string, string>> = {
  ALL: 'Full table scan',
  index: 'Full index scan',
  range: 'Index range scan',
  ref: 'Index lookup',
  eq_ref: 'Unique index lookup',
  ref_or_null: 'Index lookup (or NULL)',
  const: 'Constant row',
  system: 'System table',
  fulltext: 'Full-text search',
  index_merge: 'Index merge',
  unique_subquery: 'Unique subquery lookup',
  index_subquery: 'Index subquery lookup',
};

const TABLE_SHOWN = new Set(['table_name', 'key', 'rows_produced_per_join', 'r_rows', 'r_total_time_ms', 'r_loops', 'cost_info']);

function costInfo(obj: Record<string, unknown>): Record<string, unknown> {
  return isRecord(obj['cost_info']) ? obj['cost_info'] : {};
}

function tableNode(table: Record<string, unknown>): PlanDraft {
  const cost = costInfo(table);
  const accessType = str(table['access_type']);
  const read = num(cost['read_cost']);
  const evaluate = num(cost['eval_cost']);
  const loops = num(table['r_loops']);
  const totalMs = num(table['r_total_time_ms']);
  return {
    operation: accessType ? (ACCESS_LABELS[accessType] ?? `Table access (${accessType})`) : 'Table access',
    relation: str(table['table_name']),
    index: str(table['key']),
    estimatedRows: num(table['rows_produced_per_join']) ?? num(table['rows_examined_per_scan']) ?? num(table['rows']),
    // prefix_cost accumulates over the join order; read + eval is this table's own share.
    estimatedCost: read !== null || evaluate !== null ? (read ?? 0) + (evaluate ?? 0) : null,
    actualRows: num(table['r_rows']),
    actualTimeMs: totalMs !== null && loops ? totalMs / loops : totalMs,
    loops,
    details: [...scalarDetails(table, TABLE_SHOWN), ...scalarDetails(cost, new Set(), 'cost: ')],
    children: childrenOf(table),
  };
}

function operationNode(key: string, obj: Record<string, unknown>): PlanDraft {
  const cost = costInfo(obj);
  return {
    operation: OPERATION_LABELS[key] ?? key,
    estimatedCost: num(cost['query_cost']) ?? num(cost['sort_cost']),
    details: [...scalarDetails(obj, new Set(['cost_info'])), ...scalarDetails(cost, new Set(), 'cost: ')],
    children: childrenOf(obj),
  };
}

/** Nodes for one key/value of the JSON; keys that are not operations are looked through. */
function walk(key: string, value: unknown): PlanDraft[] {
  if (Array.isArray(value)) {
    if (key === 'nested_loop') {
      return [{ operation: 'Nested loop join', children: value.flatMap((v) => walk('item', v)) }];
    }
    return value.flatMap((v) => walk(key, v));
  }
  if (!isRecord(value)) return [];
  if (key === 'table') return [tableNode(value)];
  if (key in OPERATION_LABELS) return [operationNode(key, value)];
  return childrenOf(value);
}

function childrenOf(obj: Record<string, unknown>): PlanDraft[] {
  return Object.entries(obj)
    .filter(([key, value]) => key !== 'cost_info' && !isScalarish(value))
    .flatMap(([key, value]) => walk(key, value));
}

const V2_SHOWN = new Set([
  'operation', 'inputs', 'table_name', 'alias', 'index_name', 'estimated_rows', 'estimated_total_cost',
  'actual_rows', 'actual_last_row_ms', 'actual_loops', 'query', 'json_schema_version',
]);

function v2Node(obj: Record<string, unknown>): PlanDraft {
  const inputs = Array.isArray(obj['inputs']) ? obj['inputs'].filter(isRecord) : [];
  // Subqueries hang off other keys (e.g. "subqueries"); any object with an operation is a child.
  const others = Object.entries(obj)
    .filter(([key, value]) => key !== 'inputs' && Array.isArray(value))
    .flatMap(([, value]) => (value as unknown[]).filter((v): v is Record<string, unknown> => isRecord(v) && typeof v['operation'] === 'string'));
  return {
    operation: str(obj['operation']) ?? 'Operation',
    relation: str(obj['table_name']) ?? str(obj['alias']),
    index: str(obj['index_name']),
    estimatedRows: num(obj['estimated_rows']),
    estimatedCost: num(obj['estimated_total_cost']),
    actualRows: num(obj['actual_rows']),
    actualTimeMs: num(obj['actual_last_row_ms']),
    loops: num(obj['actual_loops']),
    details: scalarDetails(obj, V2_SHOWN),
    children: [...inputs, ...others].map(v2Node),
  };
}

export function parseMysqlJsonPlan(raw: string): PlanDraft {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error('MySQL returned a plan in an unexpected shape.');
  }
  const v2 = isRecord(parsed['query_plan']) ? parsed['query_plan'] : typeof parsed['operation'] === 'string' ? parsed : null;
  if (v2) return v2Node(v2);
  const nodes = walk('root', parsed);
  if (nodes.length === 1) return nodes[0];
  return { operation: 'Query', children: nodes };
}
