import type { CloseResultTabsMode, ResultTabData } from '../shared/protocol';
import type { QueryResult } from '../shared/types';
import { MAX_TITLE_LENGTH } from './statementTitle';

/** Most result tabs one results panel keeps. */
export const MAX_RESULT_TABS = 20;

/** A result tab; `id` is unique within the panel for its lifetime. */
export interface ResultTab extends ResultTabData {
  /** True once the user renamed it; such titles are kept as typed. */
  readonly renamed: boolean;
}

export interface ResultTabsState {
  readonly tabs: readonly ResultTab[];
  /** Runs so far; the next run is `runs + 1`. */
  readonly runs: number;
  /** Tabs created so far, used for ids. */
  readonly created: number;
}

export const EMPTY_TABS: ResultTabsState = { tabs: [], runs: 0, created: 0 };

/** One result of a run, with the name from its `-- title:` comment, if any. */
export interface RunOutput {
  readonly result: QueryResult;
  readonly title?: string;
}

function defaultTitle(output: RunOutput, statement: number): string {
  return output.title ?? (output.result.columns.length > 0 ? `Result ${statement + 1}` : `Statement ${statement + 1}`);
}

/** `title`, or `title (2)`, `title (3)`, … when a kept tab already has that title. */
export function uniqueTitle(title: string, taken: ReadonlySet<string>): string {
  if (!taken.has(title)) return title;
  for (let n = 2; ; n++) {
    const candidate = `${title} (${n})`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Drops tabs beyond MAX_RESULT_TABS: the oldest unpinned first, then the oldest pinned. Tabs of
 * the latest run go last, unless that run alone produced more than the limit (then its first ones go).
 */
function bound(tabs: readonly ResultTab[], latestRun: number): readonly ResultTab[] {
  const excess = tabs.length - MAX_RESULT_TABS;
  if (excess <= 0) return tabs;
  const rank = (tab: ResultTab): number => (tab.run === latestRun ? 2 : tab.pinned ? 1 : 0);
  const order = tabs.map((tab, index) => ({ tab, index })).sort((a, b) => rank(a.tab) - rank(b.tab) || a.index - b.index);
  const dropped = new Set(order.slice(0, excess).map((entry) => entry.tab.id));
  return tabs.filter((tab) => !dropped.has(tab.id));
}

/** A run finished: unpinned tabs are replaced by its results; pinned tabs stay before them. */
export function applyRun(state: ResultTabsState, outputs: readonly RunOutput[]): ResultTabsState {
  const run = state.runs + 1;
  const kept = state.tabs.filter((tab) => tab.pinned);
  const taken = new Set(kept.map((tab) => tab.title));
  const added = outputs.map((output, statement): ResultTab => {
    const title = uniqueTitle(defaultTitle(output, statement), taken);
    taken.add(title);
    return { id: `t${state.created + statement + 1}`, title, renamed: false, pinned: false, run, statement, result: output.result };
  });
  return { tabs: bound([...kept, ...added], run), runs: run, created: state.created + outputs.length };
}

function update(state: ResultTabsState, id: string, change: (tab: ResultTab) => ResultTab): ResultTabsState {
  return { ...state, tabs: state.tabs.map((tab) => (tab.id === id ? change(tab) : tab)) };
}

export function pinTab(state: ResultTabsState, id: string, pinned: boolean): ResultTabsState {
  return update(state, id, (tab) => ({ ...tab, pinned }));
}

/** Renames a tab; a blank title is ignored. Titles are trimmed and kept short. */
export function renameTab(state: ResultTabsState, id: string, title: string): ResultTabsState {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
  return clean === '' ? state : update(state, id, (tab) => ({ ...tab, title: clean, renamed: true }));
}

/** Closes one tab, every tab but one, or all of them. Pinned tabs close too: closing is explicit. */
export function closeTabs(state: ResultTabsState, mode: CloseResultTabsMode, id?: string): ResultTabsState {
  const tabs = mode === 'all' ? [] : state.tabs.filter((tab) => (mode === 'tab' ? tab.id !== id : tab.id === id));
  return { ...state, tabs };
}
