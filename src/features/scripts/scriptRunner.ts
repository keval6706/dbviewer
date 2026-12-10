/**
 * Runs a list of SQL statements on one adapter, reporting each statement's outcome.
 * Pure (no vscode import): the panel and the integration tests both drive it.
 */
import type { DatabaseAdapter } from '../../adapters/types';
import type { Dialect } from '../../shared/types';
import type { ScriptOptions, ScriptPhase, ScriptSummary } from '../../shared/scriptsProtocol';
import { errorMessage } from '../../util/errors';

export interface StatementOutcome {
  readonly status: 'ok' | 'error' | 'skipped';
  readonly affectedRows: number | null;
  readonly rowCount: number | null;
  readonly durationMs: number | null;
  readonly error: string | null;
}

export interface RunScriptInput {
  readonly adapter: Pick<DatabaseAdapter, 'dialect' | 'query'>;
  readonly statements: readonly string[];
  readonly options: ScriptOptions;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Rows kept per query; scripts only report counts, so this stays small. */
  readonly maxRows?: number;
  readonly onStart?: (index: number) => void;
  readonly onDone?: (index: number, outcome: StatementOutcome) => void;
}

export interface ScriptResult {
  readonly outcomes: readonly StatementOutcome[];
  readonly summary: ScriptSummary;
}

const DEFAULT_MAX_ROWS = 1000;
const SKIPPED: StatementOutcome = { status: 'skipped', affectedRows: null, rowCount: null, durationMs: null, error: null };

/** SQLite's adapter persists after each statement, so an explicit transaction is not offered there. */
export function supportsScriptTransaction(dialect: Dialect): boolean {
  return dialect === 'postgres' || dialect === 'mysql';
}

function beginStatement(dialect: Dialect): string {
  return dialect === 'mysql' ? 'START TRANSACTION' : 'BEGIN';
}

interface Progress {
  readonly outcomes: StatementOutcome[];
  phase: ScriptPhase;
}

/** Runs one statement; never throws. */
async function runOne(input: RunScriptInput, sql: string): Promise<StatementOutcome> {
  const started = performance.now();
  try {
    const result = await input.adapter.query(sql, [], {
      maxRows: input.maxRows ?? DEFAULT_MAX_ROWS,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
    });
    return {
      status: 'ok',
      affectedRows: result.affectedRows,
      rowCount: result.columns.length ? result.rows.length : null,
      durationMs: result.durationMs,
      error: null,
    };
  } catch (error) {
    const message = input.signal?.aborted ? 'Stopped.' : errorMessage(error);
    return { status: 'error', affectedRows: null, rowCount: null, durationMs: performance.now() - started, error: message };
  }
}

function record(input: RunScriptInput, progress: Progress, index: number, outcome: StatementOutcome): void {
  progress.outcomes[index] = outcome;
  input.onDone?.(index, outcome);
}

/** Runs statements in order until the end, a stop, or (when asked) the first error. */
async function runStatements(input: RunScriptInput, progress: Progress, stopOnError: boolean): Promise<void> {
  for (const [index, sql] of input.statements.entries()) {
    if (input.signal?.aborted) {
      progress.phase = 'stopped';
    }
    if (progress.phase !== 'running') {
      record(input, progress, index, SKIPPED);
      continue;
    }
    input.onStart?.(index);
    const outcome = await runOne(input, sql);
    record(input, progress, index, outcome);
    if (outcome.status === 'error') {
      if (input.signal?.aborted) {
        progress.phase = 'stopped';
      } else if (stopOnError) {
        progress.phase = 'failed';
      }
    }
  }
}

/** COMMIT when everything succeeded, otherwise ROLLBACK. Returns whether the work was committed and any error. */
async function finishTransaction(input: RunScriptInput, progress: Progress): Promise<{ committed: boolean; error: string | null }> {
  const commit = progress.phase === 'running' && progress.outcomes.every((o) => o.status === 'ok');
  // No signal here: a stopped run must still be able to roll back.
  const options = { maxRows: 1, timeoutMs: input.timeoutMs };
  try {
    await input.adapter.query(commit ? 'COMMIT' : 'ROLLBACK', [], options);
    return { committed: commit, error: null };
  } catch (error) {
    if (commit) {
      await input.adapter.query('ROLLBACK', [], options).catch(() => undefined);
    }
    return { committed: false, error: `${commit ? 'COMMIT' : 'ROLLBACK'} failed: ${errorMessage(error)}` };
  }
}

function summarize(progress: Progress, durationMs: number, committed: boolean | null, extra: string | null): ScriptSummary {
  const count = (status: StatementOutcome['status']) => progress.outcomes.filter((o) => o.status === status).length;
  const succeeded = count('ok');
  const failed = count('error');
  const skipped = count('skipped');
  const phase = progress.phase === 'running' ? (failed > 0 || extra ? 'failed' : 'done') : progress.phase;
  const parts = [`${succeeded} succeeded, ${failed} failed, ${skipped} not run.`];
  if (committed !== null) {
    parts.push(committed ? 'The transaction was committed.' : 'The transaction was rolled back; nothing was changed.');
  }
  if (extra) {
    parts.push(extra);
  }
  return { phase, succeeded, failed, skipped, durationMs, committed, message: parts.join(' ') };
}

/**
 * Runs the script. With a transaction (PostgreSQL/MySQL only), the first error stops the run and
 * everything is rolled back; otherwise `stopOnError` decides whether later statements still run.
 * The adapter should be a session of its own when a transaction is used.
 */
export async function runScript(input: RunScriptInput): Promise<ScriptResult> {
  const started = performance.now();
  const progress: Progress = { outcomes: input.statements.map(() => SKIPPED), phase: 'running' };
  const transaction = input.options.transaction && supportsScriptTransaction(input.adapter.dialect);
  if (transaction) {
    try {
      await input.adapter.query(beginStatement(input.adapter.dialect), [], { maxRows: 1, signal: input.signal });
    } catch (error) {
      progress.phase = input.signal?.aborted ? 'stopped' : 'failed';
      input.statements.forEach((_, index) => input.onDone?.(index, SKIPPED));
      const extra = progress.phase === 'failed' ? `Could not start a transaction: ${errorMessage(error)}` : null;
      return { outcomes: progress.outcomes, summary: summarize(progress, performance.now() - started, null, extra) };
    }
  }
  // In a transaction, a failed statement aborts it (PostgreSQL) or leaves it half done: always stop.
  await runStatements(input, progress, transaction || input.options.stopOnError);
  const finished = transaction ? await finishTransaction(input, progress) : { committed: null, error: null };
  return { outcomes: progress.outcomes, summary: summarize(progress, performance.now() - started, finished.committed, finished.error) };
}
