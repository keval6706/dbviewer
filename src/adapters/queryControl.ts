import type { QueryOptions } from './types';

/** Why a running query was stopped early. */
export type StopReason = 'limit' | 'cancelled' | 'timeout';

export class QueryCancelledError extends Error {
  constructor(message = 'Query cancelled.') {
    super(message);
    this.name = 'QueryCancelledError';
  }
}

/**
 * Tracks one running query: the user's cancel signal, the timeout, and the row limit.
 * When any of them fires it asks the server to cancel the statement, once. `settle()` must be
 * awaited before the connection runs anything else, so a late cancel cannot hit the next query.
 */
export class QueryControl {
  private stopReason: StopReason | null = null;
  private pendingCancel: Promise<void> = Promise.resolve();
  private readonly timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onAbort = () => this.stop('cancelled');

  constructor(
    private readonly options: QueryOptions,
    private readonly cancelOnServer: () => Promise<void>,
  ) {
    if (options.signal?.aborted) {
      throw new QueryCancelledError();
    }
    options.signal?.addEventListener('abort', this.onAbort, { once: true });
    const timeout = options.timeoutMs ?? 0;
    this.timer = timeout > 0 ? setTimeout(() => this.stop('timeout'), timeout) : undefined;
  }

  get reason(): StopReason | null {
    return this.stopReason;
  }

  stop(reason: StopReason): void {
    if (this.stopReason) {
      return;
    }
    this.stopReason = reason;
    // A failed cancel request is not fatal: the query then simply runs to the end.
    this.pendingCancel = this.cancelOnServer().catch(() => undefined);
  }

  /** Stops listening and waits for any cancel request that is still in flight. */
  async settle(): Promise<void> {
    clearTimeout(this.timer);
    this.options.signal?.removeEventListener('abort', this.onAbort);
    await this.pendingCancel;
  }

  /**
   * Call after the statement finished without an error. Some queries end "successfully" when
   * interrupted (MySQL's SLEEP returns 1), so for row-returning statements a cancel or timeout
   * still counts as a failure.
   */
  throwIfStopped(returnedRows: boolean): void {
    // A write that completed is committed; reporting it as cancelled would be wrong.
    if (returnedRows && (this.stopReason === 'cancelled' || this.stopReason === 'timeout')) {
      throw this.explain(new Error('Query interrupted'));
    }
  }

  /** Turns the server's "query was cancelled" error into a message that says why. */
  explain(error: unknown): Error {
    if (this.stopReason === 'cancelled') {
      return new QueryCancelledError();
    }
    if (this.stopReason === 'timeout') {
      const seconds = Math.round((this.options.timeoutMs ?? 0) / 1000);
      return new Error(
        `The query ran longer than ${seconds} s and was cancelled. Raise "dataStudio.queryTimeoutSeconds" to allow longer queries.`,
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
