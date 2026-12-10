import { describe, expect, it, vi } from 'vitest';
import { QueryCancelledError, QueryControl } from '../../src/adapters/queryControl';

describe('QueryControl', () => {
  it('refuses to start when already cancelled', () => {
    const controller = new AbortController();
    controller.abort();
    expect(() => new QueryControl({ maxRows: 10, signal: controller.signal }, async () => undefined)).toThrow(QueryCancelledError);
  });

  it('asks the server to cancel once, whatever triggers it', async () => {
    const cancel = vi.fn(async () => undefined);
    const controller = new AbortController();
    const control = new QueryControl({ maxRows: 10, signal: controller.signal }, cancel);
    control.stop('limit');
    controller.abort();
    control.stop('timeout');
    await control.settle();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(control.reason).toBe('limit');
  });

  it('cancels after the timeout and explains why', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(async () => undefined);
      const control = new QueryControl({ maxRows: 10, timeoutMs: 2000 }, cancel);
      vi.advanceTimersByTime(1999);
      expect(cancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(cancel).toHaveBeenCalledTimes(1);
      await control.settle();
      expect(control.explain(new Error('canceling statement')).message).toMatch(/longer than 2 s/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a user cancel as QueryCancelledError and passes other errors through', async () => {
    const controller = new AbortController();
    const control = new QueryControl({ maxRows: 10, signal: controller.signal }, async () => undefined);
    const original = new Error('syntax error');
    expect(control.explain(original)).toBe(original);
    controller.abort();
    expect(control.explain(new Error('x'))).toBeInstanceOf(QueryCancelledError);
    await control.settle();
  });

  it('survives a failing cancel request', async () => {
    const control = new QueryControl({ maxRows: 1 }, async () => {
      throw new Error('cannot connect');
    });
    control.stop('limit');
    await expect(control.settle()).resolves.toBeUndefined();
  });

  it('fails a cancelled row query but keeps a completed write', async () => {
    const controller = new AbortController();
    const control = new QueryControl({ maxRows: 1, signal: controller.signal }, async () => undefined);
    controller.abort();
    await control.settle();
    expect(() => control.throwIfStopped(false)).not.toThrow();
    expect(() => control.throwIfStopped(true)).toThrow(QueryCancelledError);
  });
});
