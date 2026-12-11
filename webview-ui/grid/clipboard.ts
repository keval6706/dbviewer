import { notifications } from '@mantine/notifications';
import { post } from '../vscode';

/**
 * Puts text on the clipboard. navigator.clipboard works in VS Code webviews during a user
 * gesture; when it is refused (no focus, older hosts) the extension host writes it instead.
 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    post({ type: 'copyToClipboard', text });
  }
}

/** Copies and shows a short confirmation, e.g. "Copied 12 cells as CSV". */
export async function copyWithNotice(text: string, what: string): Promise<void> {
  if (text === '') {
    notifications.show({ color: 'blue', message: 'Nothing to copy.', autoClose: 2000 });
    return;
  }
  await copyText(text);
  notifications.show({ color: 'teal', message: `Copied ${what}.`, autoClose: 1500 });
}
