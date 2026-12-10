import { useEffect } from 'react';
import type { HostMessage, WebviewMessage } from '../src/shared/protocol';

interface VsCodeApi {
  postMessage(message: unknown): void;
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

/** Sends any feature protocol's message to the host. */
export function postMessage<T extends { readonly type: string }>(message: T): void {
  api.postMessage(message);
}

/**
 * Subscribes to a feature protocol's host messages and sends `{ type: 'ready' }` once mounted,
 * like useHostMessages but for panels with their own message types.
 */
export function useMessages<T>(handler: (message: T) => void): void {
  useEffect(() => {
    const listener = (event: MessageEvent<T>) => handler(event.data);
    window.addEventListener('message', listener);
    api.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', listener);
  }, []);
}
