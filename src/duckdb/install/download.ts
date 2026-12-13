// Not "node:https": VS Code adds its proxy and certificate settings only to modules loaded as "https".
import * as https from 'https';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import { errorMessage } from '../../util/errors';

export const DOWNLOAD_HOST = 'registry.npmjs.org';
const MAX_REDIRECTS = 3;
const STALL_MS = 30_000;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export type HttpsGet = (url: URL, options: RequestOptions, onResponse: (response: IncomingMessage) => void) => ClientRequest;

export interface DownloadOptions {
  /** Exact size of the file; anything longer or shorter fails. */
  readonly size: number;
  /** Aborting rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  readonly onProgress?: (receivedBytes: number) => void;
  /** Gives up when nothing arrives for this long. */
  readonly stallMs?: number;
  /** Replaced by unit tests, which use a local server. */
  readonly get?: HttpsGet;
}

type Outcome = { readonly bytes: Buffer } | { readonly location: string };

/** Accepts only https://registry.npmjs.org/…, for the first address and for every redirect. */
function allowedUrl(address: string, base?: URL): URL {
  const url = URL.canParse(address, base?.href) ? new URL(address, base) : undefined;
  if (!url || url.protocol !== 'https:' || url.host !== DOWNLOAD_HOST || url.username || url.password) {
    throw new Error(`The download was redirected to ${url?.host || 'an invalid address'}, which is not allowed.`);
  }
  return url;
}

function request(url: URL, options: DownloadOptions): Promise<Outcome> {
  const { size, signal, onProgress, stallMs = STALL_MS, get = https.get } = options;
  return new Promise<Outcome>((resolve, reject) => {
    const fail = (error: unknown): void => {
      finish();
      reject(error);
      clientRequest.destroy();
    };
    const succeed = (outcome: Outcome): void => {
      finish();
      resolve(outcome);
    };
    const onAbort = (): void => fail(signal?.reason);
    const stalled = setTimeout(
      () => fail(new Error(`Nothing arrived for ${Math.round(stallMs / 1000)} seconds.`)),
      stallMs,
    );
    const finish = (): void => {
      clearTimeout(stalled);
      signal?.removeEventListener('abort', onAbort);
    };
    const onResponse = (response: IncomingMessage): void => {
      stalled.refresh();
      response.on('error', () => fail(new Error('The connection was closed before the download finished.')));
      const status = response.statusCode ?? 0;
      if (REDIRECTS.has(status)) {
        response.destroy();
        return succeed({ location: response.headers.location ?? '' });
      }
      if (status !== 200) return fail(new Error(`The server answered with status ${status}.`));

      const bytes = Buffer.alloc(size);
      let received = 0;
      response.on('data', (chunk: Buffer) => {
        stalled.refresh();
        if (received + chunk.length > size) return fail(new Error('The file is larger than expected.'));
        received += chunk.copy(bytes, received);
        onProgress?.(received);
      });
      response.on('end', () => {
        if (received < size) return fail(new Error('The connection was closed before the download finished.'));
        succeed({ bytes });
      });
    };
    const clientRequest = get(url, { headers: { accept: 'application/octet-stream' } }, onResponse);
    clientRequest.on('error', (error) => fail(new Error(errorMessage(error))));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Downloads a file of a known size into memory, over HTTPS and only from the npm registry. */
export async function download(address: string, options: DownloadOptions): Promise<Buffer> {
  let url = allowedUrl(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    options.signal?.throwIfAborted();
    const outcome = await request(url, options);
    if ('bytes' in outcome) return outcome.bytes;
    url = allowedUrl(outcome.location, url);
  }
  throw new Error('The download was redirected too many times.');
}
