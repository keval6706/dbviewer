import * as vscode from 'vscode';
import { errorMessage } from './errors';

let channel: vscode.LogOutputChannel | undefined;

/** Creates the "Data Studio" log in the Output panel. Its level follows VS Code's log level setting. */
export function initLog(): vscode.LogOutputChannel {
  channel ??= vscode.window.createOutputChannel('Data Studio', { log: true });
  return channel;
}

export function showLog(): void {
  channel?.show(true);
}

/**
 * Logging helpers. SQL text and values are logged only at trace level, because they can contain
 * personal or confidential data; passwords and other secrets are never logged.
 */
export const log = {
  trace: (message: string) => channel?.trace(message),
  info: (message: string) => channel?.info(message),
  warn: (message: string) => channel?.warn(message),
  error: (message: string, error?: unknown) =>
    channel?.error(error === undefined ? message : `${message}: ${errorMessage(error)}`),
};

/** Shows an error with a button that opens the log. */
export function showError(message: string, error?: unknown): void {
  log.error(message, error);
  const text = error === undefined ? message : `${message}: ${errorMessage(error)}`;
  void vscode.window.showErrorMessage(`Data Studio: ${text}`, 'Show Logs').then((choice) => {
    if (choice === 'Show Logs') showLog();
  });
}
