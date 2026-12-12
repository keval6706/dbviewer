/**
 * Decides whether and how an EXPLAIN may run. EXPLAIN ANALYZE executes the statement, so a
 * statement that may write is either rolled back (PostgreSQL, DuckDB) or refused (MySQL, SQLite). Pure.
 */
import type { Dialect } from '../../shared/types';
import { blankCommentsAndStrings, isReadOnlyStatement } from '../../sql/statementSafety';

export interface ExplainTarget {
  readonly dialect: Dialect;
  readonly name: string;
  readonly readOnly: boolean;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
}

export type ExplainDecision =
  | { readonly kind: 'refuse'; readonly message: string }
  | {
      readonly kind: 'run';
      /** Run BEGIN / EXPLAIN ANALYZE / ROLLBACK on a session of its own. */
      readonly rollback: boolean;
      /** Ask this (modal) before running; null runs straight away. */
      readonly confirm: { readonly title: string; readonly detail: string } | null;
      readonly notes: readonly string[];
    };

/** DuckDB statements whose effects stay inside the database; COPY, ATTACH, INSTALL and the like reach beyond it. */
const UNDONE_BY_ROLLBACK = /^\s*(?:with|insert|update|delete|merge|truncate|create|alter|drop)\b/i;

const PLAIN: Extract<ExplainDecision, { kind: 'run' }> = { kind: 'run', rollback: false, confirm: null, notes: [] };

export function decideExplain(target: ExplainTarget, sql: string, analyze: boolean): ExplainDecision {
  if (!analyze) {
    // Plain EXPLAIN only plans; nothing runs, so read-only and production connections are fine.
    return PLAIN;
  }
  if (target.dialect === 'sqlite') {
    return { ...PLAIN, notes: ['SQLite has no EXPLAIN ANALYZE, so this is the planned query without actual rows or times.'] };
  }
  const writes = !isReadOnlyStatement(sql, target.dialect);
  const production = target.environment === 'production';
  if (writes && target.readOnly) {
    return {
      kind: 'refuse',
      message: `"${target.name}" is a read-only connection, and EXPLAIN ANALYZE would run this statement, which could change data. Use Explain Statement instead: it only plans.`,
    };
  }
  if (writes && target.dialect === 'mysql') {
    return {
      kind: 'refuse',
      message:
        'EXPLAIN ANALYZE runs the statement, and this one could change data. MySQL cannot reliably undo that ' +
        '(DDL and some engines commit on their own), so Data Studio does not analyze it. Use Explain Statement to see the plan without running it.',
    };
  }
  if (writes && target.dialect === 'duckdb' && !UNDONE_BY_ROLLBACK.test(blankCommentsAndStrings(sql))) {
    return {
      kind: 'refuse',
      message:
        'EXPLAIN ANALYZE runs the statement, and a transaction cannot undo what this one does (such as writing a file), ' +
        'so Data Studio does not analyze it. Use Explain Statement to see the plan without running it.',
    };
  }
  if (writes) {
    return {
      kind: 'run',
      rollback: true,
      confirm: {
        title: production ? `Run EXPLAIN ANALYZE on PRODUCTION (${target.name})?` : 'Run EXPLAIN ANALYZE on a statement that changes data?',
        detail:
          'EXPLAIN ANALYZE executes the statement to measure it. It will run inside a transaction that is rolled back afterwards, ' +
          'so the data changes are undone, but it still takes row locks while it runs, fires triggers, and advances sequences.',
      },
      notes: ['The statement ran inside a transaction that was rolled back, so its changes were undone.'],
    };
  }
  if (production) {
    return {
      kind: 'run',
      rollback: false,
      confirm: {
        title: `Run EXPLAIN ANALYZE on PRODUCTION (${target.name})?`,
        detail: 'EXPLAIN ANALYZE executes the query to measure it, which puts the same load on the server as running it.',
      },
      notes: [],
    };
  }
  return PLAIN;
}
