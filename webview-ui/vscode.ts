import { useEffect } from 'react';
import type { HostMessage, WebviewMessage } from '../src/shared/protocol';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api: VsCodeApi = acquireVsCodeApi();

export function post(message: WebviewMessage): void {
  api.postMessage(message);
}

/** Subscribes to host messages and tells the host the view is ready once mounted. */
export function useHostMessages(handler: (message: HostMessage) => void): void {
  useEffect(() => {
    const listener = (event: MessageEvent<HostMessage>) => handler(event.data);
    window.addEventListener('message', listener);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', listener);
    // The handler is a stable dispatcher; registering once avoids duplicate "ready" messages.
  }, []);
}
