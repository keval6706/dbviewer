/**
 * Execution plans: the normalized plan tree and the messages of the "plan" webview.
 * Plain JSON only, since everything here crosses postMessage.
 */
import type { Dialect } from './types';

export interface PlanDetail {
  readonly key: string;
  readonly value: string;
}

/** One operation of a plan, the same shape for PostgreSQL, MySQL and SQLite. */
export interface PlanNode {
  /** Path from the root ("0", "0.1", …), unique within the plan. */
  readonly id: string;
  readonly operation: string;
  /** Table (or other relation) the operation reads, when it reads one. */
  readonly relation: string | null;
  readonly index: string | null;
  /** Planner's row estimate, per loop. */
  readonly estimatedRows: number | null;
  /** Planner's cost, including the node's children where the database reports it that way. */
  readonly estimatedCost: number | null;
  /** Rows actually produced, per loop (analyzed plans only). */
  readonly actualRows: number | null;
  /** Time of one loop in milliseconds, including children (analyzed plans only). */
  readonly actualTimeMs: number | null;
  readonly loops: number | null;
  readonly details: readonly PlanDetail[];
  readonly children: readonly PlanNode[];
}

/** Derived figures for one node, computed on the host so the webview only draws. */
export interface PlanNodeMetrics {
  /** Time spent in this node alone (total minus children), in ms. */
  readonly selfTimeMs: number | null;
  /** Cost of this node alone (cost minus children), when costs are cumulative. */
  readonly selfCost: number | null;
  /** Share of the whole plan's time (or cost, when not analyzed), 0..1. */
  readonly share: number | null;
  /** actual/estimated rows, or its inverse when the planner overestimated; ≥ 1. Null when unknown. */
  readonly misestimate: number | null;
  /** Under: more rows than estimated. Over: fewer. */
  readonly misestimateDirection: 'under' | 'over' | null;
}

export interface Plan {
  readonly dialect: Dialect;
  readonly analyzed: boolean;
  /** The SQL that was explained (without the EXPLAIN prefix). */
  readonly sql: string;
  /** The EXPLAIN statement actually sent. */
  readonly explainSql: string;
  readonly root: PlanNode;
  readonly planningTimeMs: number | null;
  readonly executionTimeMs: number | null;
  /** What the database returned, for the Raw tab. */
  readonly raw: string;
  readonly rawFormat: 'json' | 'text';
  readonly metrics: Readonly<Record<string, PlanNodeMetrics>>;
  /** Id of the node with the largest self time (or self cost); null when nothing is measured. */
  readonly hottestId: string | null;
  /** Shown above the plan, e.g. "Changes were rolled back". */
  readonly notes: readonly string[];
}

/** Nodes whose estimate is off by at least this factor are flagged. */
export const MISESTIMATE_FACTOR = 10;

export type PlanHostMessage =
  | { readonly type: 'planLoading'; readonly title: string; readonly sql: string; readonly analyze: boolean }
  | { readonly type: 'plan'; readonly title: string; readonly plan: Plan }
  | { readonly type: 'planError'; readonly title: string; readonly sql: string; readonly analyze: boolean; readonly error: string };

export type PlanWebviewMessage =
  | { readonly type: 'ready' }
  /** Stop the EXPLAIN in progress. */
  | { readonly type: 'cancel' }
  /** Explain the same statement again, the same way; the host keeps the SQL. */
  | { readonly type: 'refresh' };
