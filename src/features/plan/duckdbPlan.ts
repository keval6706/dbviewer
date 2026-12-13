/** Parses DuckDB `EXPLAIN ([ANALYZE,] FORMAT JSON)` output. */
import { isRecord, num, type PlanDraft, scalarDetails, str } from './planTree';

export interface DuckDbPlanParts {
  readonly root: PlanDraft;
  readonly planningTimeMs: number | null;
  readonly executionTimeMs: number | null;
}

const MS = 1000;
/** Nodes that only carry the result of EXPLAIN ANALYZE itself. */
const WRAPPERS = new Set(['RESULT_COLLECTOR', 'EXECUTE', 'EXPLAIN_ANALYZE', 'QUERY']);
const SHOWN = new Set(['Estimated Cardinality', 'Table', 'Function']);

const children = (node: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(node.children) ? node.children.filter(isRecord) : [];

/** `PERFECT_HASH_GROUP_BY` → `Perfect Hash Group By`. */
function readable(name: string): string {
  return name.trim().toLowerCase().replace(/_+/g, ' ').replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/** Seconds spent in this operator alone; the plan tree wants the time including its inputs. */
function inclusiveSeconds(node: Record<string, unknown>): number | null {
  const own = num(node.timing);
  if (own === null) return null;
  return children(node).reduce((sum, child) => sum + (inclusiveSeconds(child) ?? 0), own);
}

function nodeOf(node: Record<string, unknown>): PlanDraft {
  const extra = isRecord(node.extra_info) ? node.extra_info : {};
  const seconds = inclusiveSeconds(node);
  const scanned = num(node.rows_scanned);
  return {
    operation: readable(str(node.name) ?? 'Unknown'),
    relation: str(extra.Table) ?? str(extra.Function),
    estimatedRows: num(extra['Estimated Cardinality']),
    actualRows: num(node.intermediate_rows),
    actualTimeMs: seconds === null ? null : seconds * MS,
    details: [...scalarDetails(extra, SHOWN), ...(scanned ? [{ key: 'Rows Scanned', value: String(scanned) }] : [])],
    children: children(node).map(nodeOf),
  };
}

function unwrap(node: Record<string, unknown>): Record<string, unknown> {
  const [only] = children(node);
  return only && WRAPPERS.has(str(node.name) ?? '') ? unwrap(only) : node;
}

/** Plain EXPLAIN gives a list of operators; EXPLAIN ANALYZE a profile that holds them under `operator`. */
export function parseDuckDbPlan(raw: string): DuckDbPlanParts {
  const parsed: unknown = JSON.parse(raw);
  const profile = isRecord(parsed) ? parsed : {};
  const operators = Array.isArray(parsed) ? parsed : profile.operator;
  const top = Array.isArray(operators) ? operators.find(isRecord) : undefined;
  if (!top) {
    throw new Error('DuckDB returned a plan in an unexpected shape.');
  }
  const total = isRecord(profile.query) ? num(profile.query.total_time) : null;
  return { root: nodeOf(unwrap(top)), planningTimeMs: null, executionTimeMs: total === null ? null : total * MS };
}
