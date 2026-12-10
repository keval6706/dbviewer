/** Parses PostgreSQL `EXPLAIN (FORMAT JSON[, ANALYZE, BUFFERS])` output. */
import { isRecord, num, type PlanDraft, scalarDetails, str } from './planTree';

/** Keys shown as node fields, or too noisy to list as details. */
const SHOWN = new Set([
  'Node Type', 'Plans', 'Relation Name', 'Schema', 'Alias', 'Index Name', 'Startup Cost', 'Total Cost',
  'Plan Rows', 'Plan Width', 'Actual Startup Time', 'Actual Total Time', 'Actual Rows', 'Actual Loops',
  'Parallel Aware', 'Async Capable', 'Operation', 'Join Type', 'Strategy', 'Partial Mode', 'CTE Name', 'Function Name',
]);

export interface PostgresPlanParts {
  readonly root: PlanDraft;
  readonly planningTimeMs: number | null;
  readonly executionTimeMs: number | null;
}

function operationOf(node: Record<string, unknown>): string {
  // ModifyTable carries the real verb in "Operation" (Insert, Update, Delete, Merge).
  const type = (node['Node Type'] === 'ModifyTable' ? str(node['Operation']) : null) ?? str(node['Node Type']) ?? 'Unknown';
  const parallel = node['Parallel Aware'] === true ? 'Parallel ' : '';
  const join = str(node['Join Type']);
  const strategy = str(node['Strategy']);
  const partial = str(node['Partial Mode']);
  // "Hash Join" + "Left" reads as "Hash Left Join", as psql's text format prints it.
  if (join && join !== 'Inner' && / Join$/.test(type)) {
    return `${parallel}${type.replace(/ Join$/, ` ${join} Join`)}`;
  }
  if (type === 'Aggregate' && strategy && strategy !== 'Plain') {
    const prefix = partial && partial !== 'Simple' ? `${partial} ` : '';
    return `${parallel}${prefix}${strategy === 'Hashed' ? 'HashAggregate' : strategy === 'Sorted' ? 'GroupAggregate' : `${strategy} Aggregate`}`;
  }
  return `${parallel}${type}`;
}

function relationOf(node: Record<string, unknown>): string | null {
  const name = str(node['Relation Name']);
  if (name) {
    const schema = str(node['Schema']);
    const alias = str(node['Alias']);
    const qualified = schema ? `${schema}.${name}` : name;
    return alias && alias !== name ? `${qualified} ${alias}` : qualified;
  }
  return str(node['CTE Name']) ?? str(node['Function Name']);
}

/** Buffer counters that stayed at zero only add noise. */
function isNoise(key: string, value: unknown): boolean {
  return / Blocks$| I\/O (?:Read|Write) Time$/.test(key) && (value === 0 || value === null);
}

function nodeOf(node: Record<string, unknown>): PlanDraft {
  const loops = num(node['Actual Loops']);
  const children = Array.isArray(node['Plans']) ? node['Plans'].filter(isRecord).map(nodeOf) : [];
  const details = scalarDetails(node, SHOWN).filter((d) => !isNoise(d.key, node[d.key]));
  return {
    operation: operationOf(node),
    relation: relationOf(node),
    index: str(node['Index Name']),
    estimatedRows: num(node['Plan Rows']),
    estimatedCost: num(node['Total Cost']),
    actualRows: num(node['Actual Rows']),
    actualTimeMs: num(node['Actual Total Time']),
    loops,
    details: loops === 0 ? [{ key: 'Note', value: 'Never executed' }, ...details] : details,
    children,
  };
}

/** `raw` is the JSON text of the single EXPLAIN row. */
export function parsePostgresPlan(raw: string): PostgresPlanParts {
  const parsed: unknown = JSON.parse(raw);
  const top = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!isRecord(top) || !isRecord(top['Plan'])) {
    throw new Error('PostgreSQL returned a plan in an unexpected shape.');
  }
  const root = nodeOf(top['Plan']);
  const triggers = Array.isArray(top['Triggers']) ? top['Triggers'].filter(isRecord) : [];
  // Trigger time is not part of any node; list it on the root so it is not lost.
  const triggerDetails = triggers.map((t) => ({
    key: `Trigger ${str(t['Trigger Name']) ?? '?'}`,
    value: `${num(t['Time']) ?? '?'} ms, ${num(t['Calls']) ?? '?'} call(s)`,
  }));
  return {
    root: triggerDetails.length ? { ...root, details: [...(root.details ?? []), ...triggerDetails] } : root,
    planningTimeMs: num(top['Planning Time']),
    executionTimeMs: num(top['Execution Time']),
  };
}
