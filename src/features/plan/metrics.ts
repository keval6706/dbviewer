/** Self time, self cost, share of the total and misestimates for each plan node. Pure. */
import { MISESTIMATE_FACTOR, type PlanNode, type PlanNodeMetrics } from '../../shared/planProtocol';
import { flatten } from './planTree';

export interface PlanMetrics {
  readonly metrics: Readonly<Record<string, PlanNodeMetrics>>;
  readonly hottestId: string | null;
}

/** Time of all loops of a node, including its children. */
function totalTime(node: PlanNode): number | null {
  if (node.actualTimeMs === null) return null;
  return node.actualTimeMs * (node.loops ?? 1);
}

function selfOf(node: PlanNode, value: (n: PlanNode) => number | null): number | null {
  const own = value(node);
  if (own === null) return null;
  const children = node.children.reduce((sum, child) => sum + (value(child) ?? 0), 0);
  // Parallel workers and loops can make children add up to more than the parent; never go negative.
  return Math.max(0, own - children);
}

function misestimateOf(node: PlanNode): Pick<PlanNodeMetrics, 'misestimate' | 'misestimateDirection'> {
  if (node.actualRows === null || node.estimatedRows === null || node.loops === 0) {
    return { misestimate: null, misestimateDirection: null };
  }
  const actual = Math.max(node.actualRows, 1);
  const estimate = Math.max(node.estimatedRows, 1);
  return actual >= estimate
    ? { misestimate: actual / estimate, misestimateDirection: actual > estimate ? 'under' : null }
    : { misestimate: estimate / actual, misestimateDirection: 'over' };
}

export function isMisestimated(m: PlanNodeMetrics): boolean {
  return m.misestimate !== null && m.misestimate >= MISESTIMATE_FACTOR;
}

/**
 * Shares are of time when the plan was analyzed, else of cost. The hottest node is the one with
 * the largest self time (or self cost); none when the plan carries neither.
 */
export function computeMetrics(root: PlanNode, executionTimeMs: number | null): PlanMetrics {
  const nodes = flatten(root);
  const selfTimes = new Map(nodes.map((n) => [n.id, selfOf(n, totalTime)]));
  const selfCosts = new Map(nodes.map((n) => [n.id, selfOf(n, (x) => x.estimatedCost)]));
  const timed = nodes.some((n) => selfTimes.get(n.id) !== null);
  const sumOf = (values: Map<string, number | null>) => [...values.values()].reduce<number>((s, v) => s + (v ?? 0), 0);
  const total = timed ? (executionTimeMs ?? totalTime(root) ?? sumOf(selfTimes)) : (root.estimatedCost ?? sumOf(selfCosts));
  const shareSource = timed ? selfTimes : selfCosts;

  const metrics: Record<string, PlanNodeMetrics> = {};
  let hottestId: string | null = null;
  let hottest = 0;
  for (const node of nodes) {
    const value = shareSource.get(node.id) ?? null;
    metrics[node.id] = {
      selfTimeMs: selfTimes.get(node.id) ?? null,
      selfCost: selfCosts.get(node.id) ?? null,
      share: value !== null && total > 0 ? Math.min(1, value / total) : null,
      ...misestimateOf(node),
    };
    if (value !== null && value > hottest) {
      hottest = value;
      hottestId = node.id;
    }
  }
  return { metrics, hottestId };
}
