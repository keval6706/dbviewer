import type { FileOverviewWebviewMessage } from '../../../src/shared/fileOverviewProtocol';
import { postMessage } from '../../vscode';

export function send(message: FileOverviewWebviewMessage): void {
  postMessage(message);
}
