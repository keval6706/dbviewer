/**
 * Builds "blocked → blocking" chains from wait edges. Pure, so it is unit-tested without a server.
 */
import type { BlockingChain, BlockingEdge, HeadBlocker } from '../../shared/monitorProtocol';

/** Each session's direct blockers, sorted and de-duplicated. */
function blockersOf(edges: readonly BlockingEdge[]): ReadonlyMap<number, readonly number[]> {
  const map = new Map<number, Set<number>>();
  for (const edge of edges) {
    const set = map.get(edge.blockedId) ?? new Set<number>();
    set.add(edge.blockingId);
    map.set(edge.blockedId, set);
  }
  return new Map([...map].map(([id, set]) => [id, [...set].sort((a, b) => a - b)]));
}

/**
 * For every blocked session, the path to a session that is not itself blocked. When a session
 * waits on several others, one chain per blocker is returned. Loops (deadlocks) end where they repeat.
 */
export function buildChains(edges: readonly BlockingEdge[], maxChains = 500): BlockingChain[] {
  const blockers = blockersOf(edges);
  const chains: BlockingChain[] = [];
  const walk = (path: readonly number[]): void => {
    if (chains.length >= maxChains) return;
    const last = path[path.length - 1];
    const next = blockers.get(last) ?? [];
    if (next.length === 0) {
      chains.push({ ids: path, cycle: false });
      return;
    }
    for (const id of next) {
      if (path.includes(id)) {
        chains.push({ ids: [...path, id], cycle: true });
      } else {
        walk([...path, id]);
      }
    }
  };
  for (const blocked of [...blockers.keys()].sort((a, b) => a - b)) {
    walk([blocked]);
  }
  return chains;
}

/**
 * Sessions that block others without waiting themselves, with how many sessions wait behind them.
 * Ending one of these usually clears the whole pile-up.
 */
export function headBlockers(edges: readonly BlockingEdge[]): HeadBlocker[] {
  const blockers = blockersOf(edges);
  const waiters = new Map<number, Set<number>>();
  for (const edge of edges) {
    const set = waiters.get(edge.blockingId) ?? new Set<number>();
    set.add(edge.blockedId);
    waiters.set(edge.blockingId, set);
  }
  const countBehind = (id: number): number => {
    const seen = new Set<number>();
    const stack = [...(waiters.get(id) ?? [])];
    while (stack.length) {
      const next = stack.pop() as number;
      if (next === id || seen.has(next)) continue;
      seen.add(next);
      stack.push(...(waiters.get(next) ?? []));
    }
    return seen.size;
  };
  return [...waiters.keys()]
    .filter((id) => !blockers.has(id))
    .map((id) => ({ id, waiting: countBehind(id) }))
    .sort((a, b) => b.waiting - a.waiting || a.id - b.id);
}
