import type { HostMessage, ResultTabData, ResultTabInfo } from '../../../src/shared/protocol';

export type ResultsMessage = Extract<HostMessage, { type: 'queryResults' }>;

/** Value of the Messages tab in the tab list; result tabs use their ids. */
export const MESSAGES_TAB = 'messages';

export interface ResultsState {
  readonly message: ResultsMessage;
  readonly tabs: readonly ResultTabData[];
  /** A tab id, or MESSAGES_TAB. */
  readonly active: string;
}

/** Tabs of a message from an older host that sent only `results`. */
function tabsOf(message: ResultsMessage): readonly ResultTabData[] {
  if (message.tabs) return message.tabs;
  return message.results.map((result, i) => ({
    id: `r${i}`,
    title: result.columns.length ? `Result ${i + 1}` : `Statement ${i + 1}`,
    pinned: false,
    run: message.run ?? 0,
    statement: i,
    result,
  }));
}

/** Notices, warnings and errors of the last run. */
export function messageCount(message: ResultsMessage): number {
  return (message.messages ?? []).reduce((sum, s) => sum + s.messages.length + (s.error ? 1 : 0), 0);
}

/** Column names of each tab of one run, to tell a re-run of the same statements (e.g. auto-refresh). */
function runShape(tabs: readonly ResultTabData[], run: number | undefined): string {
  return tabs
    .filter((t) => t.run === run)
    .map((t) => t.result.columns.join('\u0000'))
    .join('\u0001');
}

/** The tab to show after a run: the last new result with rows, which is usually the one people want. */
function pickActive(tabs: readonly ResultTabData[], run: number | undefined, message: ResultsMessage, current: string): string {
  const fresh = tabs.filter((t) => t.run === run);
  const withRows = fresh.filter((t) => t.result.columns.length > 0);
  const pick = withRows[withRows.length - 1] ?? fresh[fresh.length - 1];
  if (pick) return pick.id;
  if (messageCount(message) > 0) return MESSAGES_TAB;
  return tabs.some((t) => t.id === current) ? current : (tabs[tabs.length - 1]?.id ?? MESSAGES_TAB);
}

/**
 * Next state for a queryResults message. While running nothing moves. When the same statements
 * ran again without error (auto-refresh), the same position stays open.
 */
export function receiveResults(previous: ResultsState | null, message: ResultsMessage): ResultsState {
  const tabs = tabsOf(message);
  if (!previous) {
    return { message, tabs, active: pickActive(tabs, message.run, message, '') };
  }
  if (message.running || message.run === previous.message.run) {
    const active = previous.active === MESSAGES_TAB || tabs.some((t) => t.id === previous.active) ? previous.active : pickActive(tabs, message.run, message, '');
    return { message, tabs, active };
  }
  const sameShape = message.error === null && runShape(tabs, message.run) === runShape(previous.tabs, previous.message.run);
  if (sameShape) {
    const before = previous.tabs.find((t) => t.id === previous.active);
    if (previous.active === MESSAGES_TAB || before?.pinned) return { message, tabs, active: previous.active };
    const same = before ? tabs.find((t) => t.run === message.run && t.statement === before.statement) : undefined;
    if (same) return { message, tabs, active: same.id };
  }
  return { message, tabs, active: pickActive(tabs, message.run, message, previous.active) };
}

/** Applies a pin/rename/close update: the rows stay, titles and the tab list change. */
export function receiveTabs(previous: ResultsState, infos: readonly ResultTabInfo[]): ResultsState {
  const byId = new Map(previous.tabs.map((t) => [t.id, t]));
  const tabs = infos.flatMap((info) => {
    const known = byId.get(info.id);
    return known ? [{ ...known, ...info }] : [];
  });
  const active = previous.active === MESSAGES_TAB || tabs.some((t) => t.id === previous.active) ? previous.active : (tabs[tabs.length - 1]?.id ?? MESSAGES_TAB);
  return { ...previous, tabs, active };
}
