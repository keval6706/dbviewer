/**
 * Keyboard shortcuts for the table editor's row actions. They avoid keys VS Code binds globally
 * (for example Ctrl/Cmd+Shift+N opens a new window and Ctrl/Cmd+Shift+D the Run view).
 */
import { isTypingTarget } from '../inspector/keys';

export type TableActionKey = 'duplicate' | 'setNull' | 'deleteRows';

interface KeyLike {
  readonly key: string;
  readonly target: EventTarget | null;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

const isDeleteKey = (key: string): boolean => key === 'Delete' || key === 'Backspace';

export function tableActionKey(event: KeyLike): TableActionKey | null {
  if (event.altKey || isTypingTarget(event.target)) return null;
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.shiftKey && event.key.toLowerCase() === 'd') return 'duplicate';
  if (mod && !event.shiftKey && isDeleteKey(event.key)) return 'deleteRows';
  if (!mod && event.shiftKey && isDeleteKey(event.key)) return 'setNull';
  return null;
}

const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Shortcut hints for the context menu. */
export function shortcutLabel(action: TableActionKey): string {
  const mac = isMac();
  switch (action) {
    case 'duplicate':
      return mac ? '⌘D' : 'Ctrl+D';
    case 'deleteRows':
      return mac ? '⌘⌫' : 'Ctrl+Del';
    case 'setNull':
      return mac ? '⇧⌫' : 'Shift+Del';
  }
}
