import { createServer, get as httpGet, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { download, type DownloadOptions, type HttpsGet } from '../../src/duckdb/install/download';

const URL_OK = 'https://registry.npmjs.org/engine.tgz';
const BODY = Buffer.from('0123456789');

describe('download', () => {
  let server: Server;
  let requested: string[];
  let handle: (request: IncomingMessage, response: ServerResponse) => void;

  beforeEach(async () => {
    requested = [];
    server = createServer((request, response) => handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  /** Records the address asked for and answers from the local server. */
  const get: HttpsGet = (url, options, onResponse) => {
    requested.push(url.href);
    const { port } = server.address() as AddressInfo;
    return httpGet({ ...options, host: '127.0.0.1', port, path: url.pathname, agent: false }, onResponse);
  };
  const fetchIt = (options: Partial<DownloadOptions> = {}, url = URL_OK) => download(url, { size: BODY.length, get, ...options });

  it('returns the file and reports progress', async () => {
    handle = (_request, response) => {
      response.write(BODY.subarray(0, 4));
      setTimeout(() => response.end(BODY.subarray(4)), 20);
    };
    const progress: number[] = [];
    expect(await fetchIt({ onProgress: (bytes) => progress.push(bytes) })).toEqual(BODY);
    expect(progress.at(-1)).toBe(BODY.length);
    expect(requested).toEqual([URL_OK]);
  });

  it('fails when the file ends early, with or without a length', async () => {
    handle = (_request, response) => response.end(BODY.subarray(0, 5));
    await expect(fetchIt()).rejects.toThrow('closed before the download finished');
    handle = (_request, response) => {
      response.writeHead(200, { 'content-length': BODY.length });
      response.write(BODY.subarray(0, 5), () => response.destroy());
    };
    await expect(fetchIt()).rejects.toThrow('closed before the download finished');
  });

  it('stops as soon as more than the expected size arrives', async () => {
    let closed = false;
    handle = (_request, response) => {
      response.on('close', () => { closed = true; });
      response.write(Buffer.alloc(BODY.length + 1));
    };
    await expect(fetchIt()).rejects.toThrow('larger than expected');
    await expect.poll(() => closed).toBe(true);
  });

  it('follows redirects within the registry', async () => {
    handle = (request, response) => {
      if (request.url === '/engine.tgz') response.writeHead(302, { location: '/moved.tgz' }).end();
      else response.end(BODY);
    };
    expect(await fetchIt()).toEqual(BODY);
    expect(requested).toEqual([URL_OK, 'https://registry.npmjs.org/moved.tgz']);
  });

  it.each([
    'https://evil.example/engine.tgz',
    'http://registry.npmjs.org/engine.tgz',
    'https://registry.npmjs.org:8443/engine.tgz',
    'https://registry.npmjs.org.evil.example/engine.tgz',
    'https://registry.npmjs.org@evil.example/engine.tgz',
    '//evil.example/engine.tgz',
    'file:///etc/passwd',
  ])('never requests a redirect to %s', async (location) => {
    handle = (_request, response) => response.writeHead(302, { location }).end();
    await expect(fetchIt()).rejects.toThrow('not allowed');
    expect(requested).toEqual([URL_OK]);
  });

  it('refuses another first address and endless redirects', async () => {
    await expect(fetchIt({}, 'https://example.com/engine.tgz')).rejects.toThrow('not allowed');
    expect(requested).toEqual([]);
    handle = (_request, response) => response.writeHead(302, { location: '/engine.tgz' }).end();
    await expect(fetchIt()).rejects.toThrow('too many times');
  });

  it('gives up on an error status and on a stalled connection', async () => {
    handle = (_request, response) => response.writeHead(503).end();
    await expect(fetchIt()).rejects.toThrow('status 503');
    handle = (_request, response) => void response.write(BODY.subarray(0, 2));
    await expect(fetchIt({ stallMs: 60 })).rejects.toThrow('Nothing arrived');
    handle = () => undefined;
    await expect(fetchIt({ stallMs: 60 })).rejects.toThrow('Nothing arrived');
  });

  it('can be cancelled, rejecting with the reason', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    handle = (_request, response) => void response.write(BODY.subarray(0, 2), () => controller.abort(reason));
    await expect(fetchIt({ signal: controller.signal })).rejects.toBe(reason);
    await expect(fetchIt({ signal: controller.signal })).rejects.toBe(reason);
  });
});
