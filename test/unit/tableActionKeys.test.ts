import { describe, expect, it } from 'vitest';
import { tableActionKey } from '../../webview-ui/features/tableActions/keys';

const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...mods,
});

describe('tableActionKey', () => {
  it('maps Ctrl/Cmd+D to duplicate', () => {
    expect(tableActionKey(key('d', { metaKey: true }))).toBe('duplicate');
    expect(tableActionKey(key('D', { ctrlKey: true }))).toBe('duplicate');
    expect(tableActionKey(key('d', { ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('maps Shift+Delete/Backspace to set NULL', () => {
    expect(tableActionKey(key('Delete', { shiftKey: true }))).toBe('setNull');
    expect(tableActionKey(key('Backspace', { shiftKey: true }))).toBe('setNull');
    expect(tableActionKey(key('Backspace'))).toBeNull();
  });

  it('maps Ctrl/Cmd+Delete/Backspace to delete rows', () => {
    expect(tableActionKey(key('Backspace', { metaKey: true }))).toBe('deleteRows');
    expect(tableActionKey(key('Delete', { ctrlKey: true }))).toBe('deleteRows');
  });

  it('ignores Alt combinations and keys typed into inputs', () => {
    expect(tableActionKey(key('d', { metaKey: true, altKey: true }))).toBeNull();
    expect(tableActionKey({ ...key('d', { metaKey: true }), target: { tagName: 'INPUT' } as unknown as EventTarget })).toBeNull();
  });
});
