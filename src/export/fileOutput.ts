import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import type { TextOutput } from './streamWriters';

/**
 * A UTF-8 file as a TextOutput. A write returns a promise only when the stream's buffer is full,
 * so the driver is paused until the disk catches up. A write error fails the next write or close.
 */
export function fileOutput(filePath: string): TextOutput {
  const stream = createWriteStream(filePath, { encoding: 'utf8' });
  let failure: Error | undefined;
  stream.on('error', (error) => {
    failure = error;
  });
  const check = () => {
    if (failure) throw failure;
  };
  return {
    write(chunk) {
      check();
      if (stream.write(chunk)) return undefined;
      // events.once rejects if the stream emits 'error' first.
      return once(stream, 'drain').then(() => undefined);
    },
    async close() {
      if (stream.closed || stream.destroyed) {
        check();
        return;
      }
      await new Promise<void>((resolve, reject) => {
        stream.end((error?: Error | null) => (error ? reject(error) : resolve()));
      });
      check();
    },
  };
}
