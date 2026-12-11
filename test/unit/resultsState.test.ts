import { describe, expect, it } from 'vitest';
import type { ResultTabData } from '../../src/shared/protocol';
import type { QueryResult } from '../../src/shared/types';
import { MESSAGES_TAB, messageCount, receiveResults, receiveTabs, type ResultsMessage } from '../../webview-ui/features/results/resultsState';

const result = (columns: string[]): QueryResult => ({ sql: 's', columns, rows: [], affectedRows: columns.length ? null : 0, truncated: false, durationMs: 1 });
const tab = (id: string, run: number, statement: number, columns: string[], pinned = false): ResultTabData => ({ id, title: id, pinned, run, statement, result: result(columns) });

function message(run: number, tabs: ResultTabData[], extra: Partial<ResultsMessage> = {}): ResultsMessage {
  return { type: 'queryResults', title: 'x', results: tabs.filter((t) => t.run === run).map((t) => t.result), error: null, running: false, tabs, run, messages: [], ...extra };
}

describe('receiveResults', () => {
  it('opens the last new tab with rows', () => {
    const state = receiveResults(null, message(1, [tab('t1', 1, 0, ['a']), tab('t2', 1, 1, [])]));
    expect(state.active).toBe('t1');
  });

  it('opens Messages when a run produced no tabs but has messages', () => {
    const state = receiveResults(null, message(1, [], { messages: [{ statement: 0, sql: 'x', messages: [], error: { message: 'bad' } }] }));
    expect(state.active).toBe(MESSAGES_TAB);
  });

  it('keeps the same statement open when the same query runs again', () => {
    const first = receiveResults(null, message(1, [tab('t1', 1, 0, ['a']), tab('t2', 1, 1, ['b'])]));
    const picked = { ...first, active: 't1' };
    const again = receiveResults(picked, message(2, [tab('t3', 2, 0, ['a']), tab('t4', 2, 1, ['b'])]));
    expect(again.active).toBe('t3');
  });

  it('moves to the new results of a different query, even from a pinned tab', () => {
    const first = receiveResults(null, message(1, [tab('t1', 1, 0, ['a'], true)]));
    const next = receiveResults(first, message(2, [tab('t1', 1, 0, ['a'], true), tab('t2', 2, 0, ['z'])]));
    expect(next.active).toBe('t2');
  });

  it('does not move while running', () => {
    const first = { ...receiveResults(null, message(1, [tab('t1', 1, 0, ['a']), tab('t2', 1, 1, ['b'])])), active: 't1' };
    expect(receiveResults(first, message(1, first.tabs as ResultTabData[], { running: true })).active).toBe('t1');
  });
});

describe('receiveTabs', () => {
  it('updates titles and drops closed tabs, keeping rows', () => {
    const state = { ...receiveResults(null, message(1, [tab('t1', 1, 0, ['a']), tab('t2', 1, 1, ['b'])])), active: 't2' };
    const next = receiveTabs(state, [{ id: 't1', title: 'Renamed', pinned: true, run: 1, statement: 0 }]);
    expect(next.tabs).toHaveLength(1);
    expect(next.tabs[0]).toMatchObject({ title: 'Renamed', pinned: true, result: state.tabs[0].result });
    expect(next.active).toBe('t1');
  });
});

describe('messageCount', () => {
  it('counts messages and errors', () => {
    const m = message(1, [], {
      messages: [
        { statement: 0, sql: 'a', messages: [{ severity: 'NOTICE', code: null, message: 'hi', at: 0 }] },
        { statement: 1, sql: 'b', messages: [], error: { message: 'bad' } },
      ],
    });
    expect(messageCount(m)).toBe(2);
  });
});
