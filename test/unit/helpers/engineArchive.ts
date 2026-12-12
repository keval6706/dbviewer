import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { EngineRelease } from '../../../src/duckdb/install/release';

/** One entry of a hand-made tar archive. Type "0" is a file, "2" a symbolic link, "5" a folder. */
export interface FakeEntry {
  readonly name: string;
  readonly body?: string;
  readonly type?: string;
  readonly link?: string;
  readonly prefix?: string;
  /** Claims another size than the body has. */
  readonly size?: number;
}

const octal = (value: number, length: number): string => `${value.toString(8).padStart(length - 1, '0')}\0`;

function header({ name, body = '', type = '0', link = '', prefix = '', size }: FakeEntry): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0);
  block.write(octal(0o644, 8), 100);
  block.write(octal(size ?? Buffer.byteLength(body), 12), 124);
  block.write(' '.repeat(8), 148);
  block.write(type, 156);
  block.write(link, 157);
  block.write('ustar\0', 257);
  block.write(prefix, 345);
  block.write(octal(block.reduce((sum, byte) => sum + byte, 0), 8), 148);
  return block;
}

export function tar(entries: readonly FakeEntry[]): Buffer {
  const blocks = entries.flatMap((entry) => {
    const body = Buffer.from(entry.body ?? '');
    return [header(entry), body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

export const ENGINE_ENTRIES: readonly FakeEntry[] = [
  { name: 'package/libduckdb.dylib', body: 'shared library' },
  { name: 'package/package.json', body: '{}' },
  { name: 'package/README.md', body: 'read me' },
  { name: 'package/duckdb.node', body: 'binding' },
  { name: 'package/LICENSE', body: 'MIT' },
];

export const sha512 = (bytes: Uint8Array): string => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

/** A release whose expectations match `archive`, as the manifest's do for the real one. */
export function releaseOf(archive: Uint8Array, changes: Partial<EngineRelease> = {}): EngineRelease {
  return {
    version: '1.0.0',
    platform: 'darwin-arm64',
    url: 'https://registry.npmjs.org/engine/-/engine-1.0.0.tgz',
    integrity: sha512(archive),
    size: archive.length,
    unpackedSize: 1000,
    requiredFiles: ['duckdb.node', 'libduckdb.dylib'],
    optionalFiles: ['LICENSE', 'package.json'],
    ...changes,
  };
}

export const archiveOf = (entries: readonly FakeEntry[]): Buffer => gzipSync(tar(entries));
export const engineArchive = (): Buffer => archiveOf(ENGINE_ENTRIES);
