import type { CloseResultTabsMode, WebviewMessage } from '../shared/protocol';
import { closeTabs, pinTab, renameTab, type ResultTabsState } from '../query/resultTabs';

const CLOSE_MODES: ReadonlySet<string> = new Set<CloseResultTabsMode>(['tab', 'others', 'all']);
const MAX_ID_LENGTH = 40;
const MAX_TITLE_INPUT = 1000;

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

/**
 * Applies a pin, rename or close request from the (untrusted) webview to the tab state.
 * Returns undefined when the message is not one of these, or is malformed.
 */
export function applyTabMessage(state: ResultTabsState, message: WebviewMessage): ResultTabsState | undefined {
  const raw = message as unknown as Readonly<Record<string, unknown>>;
  switch (message.type) {
    case 'pinResultTab':
      return isId(raw.id) && typeof raw.pinned === 'boolean' ? pinTab(state, raw.id, raw.pinned) : undefined;
    case 'renameResultTab':
      return isId(raw.id) && typeof raw.title === 'string' && raw.title.length <= MAX_TITLE_INPUT ? renameTab(state, raw.id, raw.title) : undefined;
    case 'closeResultTabs': {
      if (typeof raw.mode !== 'string' || !CLOSE_MODES.has(raw.mode)) return undefined;
      const mode = raw.mode as CloseResultTabsMode;
      if (mode !== 'all' && !isId(raw.id)) return undefined;
      return closeTabs(state, mode, isId(raw.id) ? raw.id : undefined);
    }
    default:
      return undefined;
  }
}
