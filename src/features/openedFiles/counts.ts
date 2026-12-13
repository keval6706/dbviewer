/** Counts rows table by table, yielding between tables and stopping when the time budget runs out. */
import type { DatabaseAdapter } from '../../adapters/types';
import type { FileObjectEntry, RowCount } from '../../shared/fileOverviewProtocol';
import { buildCount } from '../../sql/dialect';
import { errorMessage } from '../../util/errors';

/** Total time one refresh may spend counting rows; later tables are shown as not counted. */
export const COUNT_BUDGET_MS = 10_000;
const COUNT_TIMEOUT_MS = 5_000;

export interface CountOptions {
  readonly budgetMs?: number;
  /** Checked between tables; true stops counting (e.g. the editor closed or a refresh started). */
  readonly cancelled: () => boolean;
  readonly onCount: (id: string, count: RowCount) => void;
  readonly now?: () => number;
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function countRows(adapter: DatabaseAdapter, objects: readonly FileObjectEntry[], options: CountOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? COUNT_BUDGET_MS);
  for (const object of objects) {
    // Let messages (clicks, the close of the editor) through between tables.
    await yieldToEventLoop();
    if (options.cancelled()) return;
    if (now() >= deadline) {
      options.onCount(object.id, { status: 'skipped' });
      continue;
    }
    const count = await adapter
      .query(buildCount(adapter.dialect, { schema: object.schema, name: object.name }), [], { maxRows: 1, timeoutMs: COUNT_TIMEOUT_MS })
      .then((r): RowCount => ({ status: 'done', rows: Number(r.rows[0]?.[0] ?? 0) }))
      .catch((error: unknown): RowCount => ({ status: 'failed', message: errorMessage(error) }));
    if (options.cancelled()) return;
    options.onCount(object.id, count);
  }
}
