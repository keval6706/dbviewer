const BLOCK = 512;

export interface TarEntry {
  /** Full name in the archive. Never use it as a path to write to. */
  readonly name: string;
  readonly isFile: boolean;
  readonly size: number;
  /** The entry's bytes; whatever is not read is skipped. */
  readonly content: AsyncIterable<Buffer>;
}

const damaged = (): Error => new Error('The DuckDB archive is damaged.');

/** Reads exact byte counts from a stream of chunks, refusing more than `maxBytes` in all. */
class ByteReader {
  private rest: Buffer = Buffer.alloc(0);
  private total = 0;

  constructor(
    private readonly source: AsyncIterator<Buffer>,
    private readonly maxBytes: number,
  ) {}

  /** Yields exactly `count` bytes; fails when the stream ends early. */
  async *take(count: number): AsyncGenerator<Buffer> {
    let left = count;
    while (left > 0) {
      if (this.rest.length === 0) this.rest = await this.next();
      const chunk = this.rest.subarray(0, left);
      this.rest = this.rest.subarray(chunk.length);
      left -= chunk.length;
      yield chunk;
    }
  }

  async block(): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of this.take(BLOCK)) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  private async next(): Promise<Buffer> {
    const { value, done } = await this.source.next();
    if (done) throw damaged();
    this.total += value.length;
    if (this.total > this.maxBytes) throw new Error('The DuckDB archive is larger than expected.');
    return value;
  }
}

function text(header: Buffer, start: number, length: number): string {
  const field = header.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end < 0 ? length : end);
}

function octal(header: Buffer, start: number, length: number): number {
  const digits = text(header, start, length).trim();
  if (!/^[0-7]+$/.test(digits)) throw damaged();
  return Number.parseInt(digits, 8);
}

/** The header checksum counts its own eight bytes as spaces. */
function checksum(header: Buffer): number {
  return header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
}

/**
 * Reads the entries of an uncompressed tar archive, in order. Extended headers (long names and the
 * like) are returned as entries that are not files and are not applied: no file we accept needs them.
 */
export async function* tarEntries(source: AsyncIterable<Buffer>, maxBytes: number): AsyncGenerator<TarEntry> {
  const chunks = source[Symbol.asyncIterator]();
  try {
    yield* readEntries(new ByteReader(chunks, maxBytes));
  } finally {
    await chunks.return?.();
  }
}

async function* readEntries(reader: ByteReader): AsyncGenerator<TarEntry> {
  for (;;) {
    const header = await reader.block();
    if (header.every((byte) => byte === 0)) return;
    if (octal(header, 148, 8) !== checksum(header)) throw damaged();
    const size = octal(header, 124, 12);
    const prefix = text(header, 257, 5) === 'ustar' ? text(header, 345, 155) : '';
    const name = text(header, 0, 100);
    const type = header[156];

    let unread = size;
    const content = async function* (): AsyncGenerator<Buffer> {
      for await (const chunk of reader.take(unread)) {
        unread -= chunk.length;
        yield chunk;
      }
    };
    // Type "0", or a zero byte in old archives, is a regular file; links, folders and devices are not.
    yield { name: prefix ? `${prefix}/${name}` : name, isFile: type === 0x30 || type === 0, size, content: content() };

    for await (const _skipped of reader.take(unread + ((BLOCK - (size % BLOCK)) % BLOCK)));
  }
}
