import { describe, expect, it } from 'vitest';
import { buildChains, headBlockers } from '../../src/features/monitor/blocking';
import type { BlockingEdge } from '../../src/shared/monitorProtocol';

const edge = (blockedId: number, blockingId: number): BlockingEdge => ({ blockedId, blockingId, lock: '', waitSeconds: null });

describe('buildChains', () => {
  it('returns nothing when nobody waits', () => {
    expect(buildChains([])).toEqual([]);
  });

  it('follows a blocked session up to the session that is not blocked', () => {
    // 30 waits on 20, which waits on 10.
    const chains = buildChains([edge(30, 20), edge(20, 10)]);
    expect(chains).toEqual([
      { ids: [20, 10], cycle: false },
      { ids: [30, 20, 10], cycle: false },
    ]);
  });

  it('returns one chain per blocker when a session waits on several', () => {
    const chains = buildChains([edge(5, 1), edge(5, 2), edge(5, 1)]);
    expect(chains.map((c) => c.ids)).toEqual([
      [5, 1],
      [5, 2],
    ]);
  });

  it('marks loops as cycles instead of recursing forever', () => {
    const chains = buildChains([edge(1, 2), edge(2, 1)]);
    expect(chains).toEqual([
      { ids: [1, 2, 1], cycle: true },
      { ids: [2, 1, 2], cycle: true },
    ]);
  });

  it('stops at the chain limit', () => {
    const edges = Array.from({ length: 50 }, (_, i) => edge(i + 100, 1));
    expect(buildChains(edges, 10)).toHaveLength(10);
  });
});

describe('headBlockers', () => {
  it('lists unblocked blockers with everyone waiting behind them', () => {
    const heads = headBlockers([edge(30, 20), edge(20, 10), edge(40, 10), edge(60, 50)]);
    expect(heads).toEqual([
      { id: 10, waiting: 3 },
      { id: 50, waiting: 1 },
    ]);
  });

  it('has no head for a pure deadlock', () => {
    expect(headBlockers([edge(1, 2), edge(2, 1)])).toEqual([]);
  });
});
