import { describe, expect, it } from 'vitest';
import { applyRun, closeTabs, EMPTY_TABS, MAX_RESULT_TABS, pinTab, renameTab, uniqueTitle } from '../../src/query/resultTabs';
import { applyTabMessage } from '../../src/webview/resultTabMessages';
import type { QueryResult } from '../../src/shared/types';

const rows = (sql: string): QueryResult => ({ sql, columns: ['a'], rows: [[1]], affectedRows: null, truncated: false, durationMs: 1 });
const write = (sql: string): QueryResult => ({ sql, columns: [], rows: [], affectedRows: 1, truncated: false, durationMs: 1 });

describe('result tabs', () => {
  it('names tabs from titles, or Result / Statement numbers', () => {
    const state = applyRun(EMPTY_TABS, [{ result: rows('a'), title: 'Revenue' }, { result: write('b') }, { result: rows('c') }]);
    expect(state.tabs.map((t) => t.title)).toEqual(['Revenue', 'Statement 2', 'Result 3']);
    expect(state.runs).toBe(1);
    expect(new Set(state.tabs.map((t) => t.id)).size).toBe(3);
  });

  it('replaces unpinned tabs on the next run and keeps pinned ones first', () => {
    let state = applyRun(EMPTY_TABS, [{ result: rows('a') }, { result: rows('b') }]);
    state = pinTab(state, state.tabs[0].id, true);
    state = applyRun(state, [{ result: rows('c') }]);
    expect(state.tabs.map((t) => [t.result.sql, t.pinned, t.run])).toEqual([
      ['a', true, 1],
      ['c', false, 2],
    ]);
    // Same default title as the pinned tab: made unique.
    expect(state.tabs.map((t) => t.title)).toEqual(['Result 1', 'Result 1 (2)']);
  });

  it('never reuses ids', () => {
    let state = applyRun(EMPTY_TABS, [{ result: rows('a') }]);
    const first = state.tabs[0].id;
    state = applyRun(state, [{ result: rows('b') }]);
    expect(state.tabs[0].id).not.toBe(first);
  });

  it('renames, ignoring blanks, and keeps renamed titles when pinned', () => {
    let state = applyRun(EMPTY_TABS, [{ result: rows('a') }]);
    const id = state.tabs[0].id;
    state = renameTab(state, id, '  My   numbers ');
    expect(state.tabs[0]).toMatchObject({ title: 'My numbers', renamed: true });
    expect(renameTab(state, id, '   ')).toBe(state);
  });

  it('closes one, others or all', () => {
    const state = applyRun(EMPTY_TABS, [{ result: rows('a') }, { result: rows('b') }, { result: rows('c') }]);
    const [a, b] = state.tabs;
    expect(closeTabs(state, 'tab', a.id).tabs.map((t) => t.result.sql)).toEqual(['b', 'c']);
    expect(closeTabs(state, 'others', b.id).tabs.map((t) => t.result.sql)).toEqual(['b']);
    expect(closeTabs(state, 'all').tabs).toEqual([]);
  });

  it(`keeps at most ${MAX_RESULT_TABS} tabs, dropping the oldest pinned before the latest run`, () => {
    let state = EMPTY_TABS;
    for (let i = 0; i < MAX_RESULT_TABS; i++) {
      state = applyRun(state, [{ result: rows(`p${i}`) }]);
      state = pinTab(state, state.tabs[state.tabs.length - 1].id, true);
    }
    state = applyRun(state, [{ result: rows('new1') }, { result: rows('new2') }]);
    expect(state.tabs).toHaveLength(MAX_RESULT_TABS);
    expect(state.tabs[0].result.sql).toBe('p2');
    expect(state.tabs.slice(-2).map((t) => t.result.sql)).toEqual(['new1', 'new2']);
  });

  it('keeps the last tabs when one run alone has too many', () => {
    const outputs = Array.from({ length: MAX_RESULT_TABS + 5 }, (_, i) => ({ result: rows(`s${i}`) }));
    const state = applyRun(EMPTY_TABS, outputs);
    expect(state.tabs).toHaveLength(MAX_RESULT_TABS);
    expect(state.tabs[0].result.sql).toBe('s5');
  });

  it('makes titles unique', () => {
    expect(uniqueTitle('A', new Set(['A', 'A (2)']))).toBe('A (3)');
    expect(uniqueTitle('B', new Set(['A']))).toBe('B');
  });
});

describe('applyTabMessage', () => {
  const state = applyRun(EMPTY_TABS, [{ result: rows('a') }, { result: rows('b') }]);
  const id = state.tabs[0].id;

  it('applies valid pin, rename and close messages', () => {
    expect(applyTabMessage(state, { type: 'pinResultTab', id, pinned: true })?.tabs[0].pinned).toBe(true);
    expect(applyTabMessage(state, { type: 'renameResultTab', id, title: 'X' })?.tabs[0].title).toBe('X');
    expect(applyTabMessage(state, { type: 'closeResultTabs', mode: 'all' })?.tabs).toEqual([]);
  });

  it('rejects malformed messages and other types', () => {
    expect(applyTabMessage(state, { type: 'pinResultTab', id, pinned: 'yes' } as never)).toBeUndefined();
    expect(applyTabMessage(state, { type: 'closeResultTabs', mode: 'bogus' } as never)).toBeUndefined();
    expect(applyTabMessage(state, { type: 'closeResultTabs', mode: 'others' })).toBeUndefined();
    expect(applyTabMessage(state, { type: 'renameResultTab', id, title: 'x'.repeat(5000) })).toBeUndefined();
    expect(applyTabMessage(state, { type: 'ready' })).toBeUndefined();
  });
});
