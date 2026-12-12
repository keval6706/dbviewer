/**
 * Builds EXPLAIN statements and turns their results into a normalized Plan. Pure: the caller
 * runs the SQL.
 */
import type { Plan } from '../../shared/planProtocol';
import { assertNever } from '../../shared/dialects';
import type { Dialect, QueryResult } from '../../shared/types';
import { blankCommentsAndStrings } from '../../sql/statementSafety';
import { parseDuckDbPlan } from './duckdbPlan';
import { computeMetrics } from './metrics';
import { parseMysqlJsonPlan } from './mysqlJsonPlan';
import { parseMysqlTreePlan } from './mysqlTreePlan';
import { finalize, type PlanDraft } from './planTree';
import { parsePostgresPlan } from './postgresPlan';
import { parseSqlitePlan } from './sqlitePlan';

export type PlanFormat = 'postgresJson' | 'mysqlJson' | 'mysqlTree' | 'sqliteRows' | 'duckdbJson';

export interface ExplainVariant {
  readonly sql: string;
  readonly format: PlanFormat;
  /** True when this form runs the statement. */
  readonly analyzed: boolean;
}

/**
 * The EXPLAIN forms to try, best first. Later ones are fallbacks for servers that reject the
 * earlier syntax (older MySQL, MariaDB).
 */
export function explainVariants(dialect: Dialect, sql: string, analyze: boolean): ExplainVariant[] {
  switch (dialect) {
    case 'postgres':
      return [{ sql: `EXPLAIN (FORMAT JSON${analyze ? ', ANALYZE, BUFFERS' : ''}) ${sql}`, format: 'postgresJson', analyzed: analyze }];
    case 'mysql':
      return analyze
        ? [
            { sql: `EXPLAIN ANALYZE ${sql}`, format: 'mysqlTree', analyzed: true },
            // MariaDB spells it ANALYZE FORMAT=JSON.
            { sql: `ANALYZE FORMAT=JSON ${sql}`, format: 'mysqlJson', analyzed: true },
          ]
        : [
            { sql: `EXPLAIN FORMAT=JSON ${sql}`, format: 'mysqlJson', analyzed: false },
            { sql: `EXPLAIN FORMAT=TREE ${sql}`, format: 'mysqlTree', analyzed: false },
          ];
    case 'sqlite':
      // SQLite has no EXPLAIN ANALYZE; the query plan is all it offers.
      return [{ sql: `EXPLAIN QUERY PLAN ${sql}`, format: 'sqliteRows', analyzed: false }];
    case 'duckdb':
      return [{ sql: `EXPLAIN (${analyze ? 'ANALYZE, ' : ''}FORMAT JSON) ${sql}`, format: 'duckdbJson', analyzed: analyze }];
    default:
      return assertNever(dialect);
  }
}

/** Removes a trailing semicolon and whitespace, which EXPLAIN would choke on inside its statement. */
export function cleanStatement(sql: string): string {
  return sql.trim().replace(/;\s*$/, '').trim();
}

/** True when the statement is itself an EXPLAIN/ANALYZE, which cannot be explained again. */
export function isExplainStatement(sql: string, dialect: Dialect): boolean {
  const first = /^\s*([a-z_]+)/i.exec(blankCommentsAndStrings(sql, dialect === 'mysql'))?.[1]?.toLowerCase();
  return first === 'explain' || first === 'analyze' || first === 'analyse';
}

/** The text of a one-column result (one plan per row, joined). */
function rawText(result: QueryResult): string {
  return result.rows.map((row) => String(row[0] ?? '')).join('\n');
}

interface Parsed {
  readonly root: PlanDraft;
  readonly planningTimeMs: number | null;
  readonly executionTimeMs: number | null;
  readonly raw: string;
  readonly rawFormat: 'json' | 'text';
}

function parse(variant: ExplainVariant, result: QueryResult): Parsed {
  const none = { planningTimeMs: null, executionTimeMs: null };
  switch (variant.format) {
    case 'postgresJson': {
      const raw = rawText(result);
      return { ...parsePostgresPlan(raw), raw, rawFormat: 'json' };
    }
    case 'mysqlJson': {
      const raw = rawText(result);
      return { root: parseMysqlJsonPlan(raw), ...none, raw, rawFormat: 'json' };
    }
    case 'mysqlTree': {
      const raw = rawText(result);
      return { root: parseMysqlTreePlan(raw), ...none, raw, rawFormat: 'text' };
    }
    case 'sqliteRows': {
      const raw = [result.columns.join('\t'), ...result.rows.map((r) => r.map((c) => String(c ?? '')).join('\t'))].join('\n');
      return { root: parseSqlitePlan(result.columns, result.rows), ...none, raw, rawFormat: 'text' };
    }
    case 'duckdbJson': {
      // Two columns: which plan it is, and the plan.
      const raw = result.rows.map((row) => String(row[1] ?? '')).join('\n');
      return { ...parseDuckDbPlan(raw), raw, rawFormat: 'json' };
    }
  }
}

export function buildPlan(dialect: Dialect, sql: string, variant: ExplainVariant, result: QueryResult, notes: readonly string[] = []): Plan {
  if (result.rows.length === 0) {
    throw new Error('The database returned no plan for this statement.');
  }
  const parsed = parse(variant, result);
  const root = finalize(parsed.root);
  const { metrics, hottestId } = computeMetrics(root, parsed.executionTimeMs);
  return {
    dialect,
    analyzed: variant.analyzed,
    sql,
    explainSql: variant.sql,
    root,
    planningTimeMs: parsed.planningTimeMs,
    executionTimeMs: parsed.executionTimeMs,
    raw: parsed.raw,
    rawFormat: parsed.rawFormat,
    metrics,
    hottestId,
    notes,
  };
}
