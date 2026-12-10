import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { DatabaseAdapter } from '../../adapters/types';
import type { ConnectionManager } from '../../connections/manager';
import { queryTimeoutMs } from '../../query/runner';
import type { Plan } from '../../shared/planProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { decideExplain } from './analyzeSafety';
import { buildPlan, explainVariants } from './explainSql';
import type { ExplainRequest } from './planPanel';

/** Plans are small; this only guards against a runaway result. */
const MAX_PLAN_ROWS = 10_000;

/** Tries each EXPLAIN form in turn; reports the first error when none works. */
async function explainOn(adapter: DatabaseAdapter, request: ExplainRequest, notes: readonly string[], signal: AbortSignal): Promise<Plan> {
  let firstError: unknown;
  for (const variant of explainVariants(adapter.dialect, request.sql, request.analyze)) {
    try {
      log.trace(`Explaining: ${variant.sql}`);
      const result = await adapter.query(variant.sql, [], { maxRows: MAX_PLAN_ROWS, signal, timeoutMs: queryTimeoutMs() });
      return buildPlan(adapter.dialect, request.sql, variant, result, notes);
    } catch (error) {
      if (signal.aborted) throw error;
      firstError ??= error;
      log.info(`EXPLAIN form not accepted, trying the next one: ${errorMessage(error)}`);
    }
  }
  throw firstError instanceof Error ? firstError : new Error(errorMessage(firstError));
}

/**
 * Runs EXPLAIN ANALYZE inside BEGIN … ROLLBACK on a session of its own, so no other tab's
 * statement can slip into the transaction and the shared session is never left mid-transaction.
 */
async function explainRolledBack(manager: ConnectionManager, request: ExplainRequest, notes: readonly string[], signal: AbortSignal): Promise<Plan> {
  const channel = `plan-${randomUUID()}`;
  try {
    const adapter = await manager.adapter(request.connectionId, request.database, channel);
    await adapter.query('BEGIN', [], { maxRows: 1 });
    try {
      return await explainOn(adapter, request, notes, signal);
    } finally {
      await adapter.query('ROLLBACK', [], { maxRows: 1 }).catch((error: unknown) => log.warn(`ROLLBACK after EXPLAIN ANALYZE failed: ${errorMessage(error)}`));
    }
  } finally {
    // Closing the session also rolls back, should the ROLLBACK above have failed.
    await manager.closeChannel(request.connectionId, request.database, channel).catch(() => undefined);
  }
}

/** Explains a request after the safety checks; null when the user declined to run it. */
export async function executeExplain(manager: ConnectionManager, request: ExplainRequest, signal: AbortSignal): Promise<Plan | null> {
  const config = manager.config(request.connectionId);
  const decision = decideExplain(config, request.sql, request.analyze);
  if (decision.kind === 'refuse') {
    throw new Error(decision.message);
  }
  if (decision.confirm) {
    const answer = await vscode.window.showWarningMessage(decision.confirm.title, { modal: true, detail: decision.confirm.detail }, 'Run EXPLAIN ANALYZE');
    if (answer !== 'Run EXPLAIN ANALYZE') return null;
  }
  const started = performance.now();
  const plan = decision.rollback
    ? await explainRolledBack(manager, request, decision.notes, signal)
    : await explainOn(await manager.adapter(request.connectionId, request.database), request, decision.notes, signal);
  log.info(`Explained a statement on "${config.name}" in ${(performance.now() - started).toFixed(0)} ms${request.analyze ? ' (analyze)' : ''}`);
  return plan;
}
