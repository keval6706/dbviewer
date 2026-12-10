/**
 * Whether the results tab may re-run its last run on a timer (auto-refresh). Pure.
 * Lives with the plan feature only because both belong to the results feature set.
 */
import type { QueryResult } from '../../shared/types';
import { isReadOnlyStatement } from '../../sql/statementSafety';

export interface RerunAvailability {
  readonly available: boolean;
  readonly reason: string | null;
}

/**
 * The panel does not know the connection's dialect, so a statement must read as read-only under
 * both the standard and the MySQL rules (MySQL runs the body of a "/*! … *\/" comment).
 */
function readOnlyEverywhere(sql: string): boolean {
  return isReadOnlyStatement(sql, false) && isReadOnlyStatement(sql, true);
}

export function rerunAvailability(hasRerun: boolean, results: readonly QueryResult[], error: string | null): RerunAvailability {
  if (!hasRerun) {
    return { available: false, reason: 'Auto-refresh is not available for these results.' };
  }
  if (results.length === 0) {
    return { available: false, reason: error ? 'The last run failed. Run the query again to use auto-refresh.' : 'Run a query first.' };
  }
  if (error) {
    return { available: false, reason: 'The last run failed. Fix it and run it again to use auto-refresh.' };
  }
  if (!results.every((r) => readOnlyEverywhere(r.sql))) {
    return { available: false, reason: 'Auto-refresh only re-runs statements that read data, and the last run changed data.' };
  }
  return { available: true, reason: null };
}
