/**
 * Runs a compare against two live adapters: pages both tables in key order and merges them.
 * No VS Code imports, so integration tests can drive it with plain adapters.
 */
import type { DatabaseAdapter } from '../../adapters/types';
import type { TableRef } from '../../shared/types';
import { buildNullKeyCount, buildPageQuery, type PageQuerySpec } from './keyset';
import { mergeDiff, type DiffResult, type Row, type RowCursor } from './merge';
import type { ComparePlan } from './plan';

export const PAGE_SIZE = 5000;
export const DEFAULT_MAX_ROWS = 200_000;

export interface CompareSideInput {
  readonly adapter: DatabaseAdapter;
  readonly table: TableRef;
}

export interface CompareOptions {
  /** Rows read from each table at most; beyond it the compare stops and is marked truncated. */
  readonly maxRows: number;
  readonly pageSize?: number;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Called after each page with the rows read so far on each side. */
  readonly onProgress?: (sourceRows: number, targetRows: number) => void;
}

export interface CompareOutcome extends DiffResult {
  /** Rows skipped because a key column is NULL. */
  readonly nullKeys: { readonly source: number; readonly target: number };
  readonly durationMs: number;
}

interface PagedCursor extends RowCursor {
  readonly read: number;
}

/** Reads `spec`'s table page by page after the last key seen, up to `maxRows` rows. */
export function pagedCursor(adapter: DatabaseAdapter, spec: PageQuerySpec, options: CompareOptions, onPage: () => void): PagedCursor {
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const keyCount = spec.keys.length;
  let buffer: readonly Row[] = [];
  let position = 0;
  let read = 0;
  let after: Row | null = null;
  let done = false;
  let truncated = false;

  const fetchPage = async (): Promise<void> => {
    const remaining = options.maxRows - read;
    // Ask for one row past the limit, to tell "exactly at the limit" from "more rows exist".
    const limit = Math.min(pageSize, remaining + 1);
    const query = buildPageQuery(spec, after, limit);
    const result = await adapter.query(query.sql, query.params, { maxRows: limit, signal: options.signal, timeoutMs: options.timeoutMs });
    let rows = result.rows;
    if (rows.length > remaining) {
      rows = rows.slice(0, remaining);
      truncated = true;
      done = true;
    } else if (rows.length < limit) {
      done = true;
    }
    buffer = rows;
    position = 0;
    read += rows.length;
    if (rows.length) after = rows[rows.length - 1].slice(0, keyCount);
    onPage();
  };

  return {
    async next() {
      while (position >= buffer.length) {
        if (done) return undefined;
        options.signal?.throwIfAborted();
        await fetchPage();
      }
      return buffer[position++];
    },
    get truncated() {
      return truncated && position >= buffer.length;
    },
    get read() {
      return read;
    },
  };
}

async function countNullKeys(side: CompareSideInput, keys: readonly string[], options: CompareOptions): Promise<number> {
  const result = await side.adapter.query(buildNullKeyCount(side.adapter.dialect, side.table, keys), [], {
    maxRows: 1,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
  return Number(result.rows[0]?.[0] ?? 0);
}

function pageSpec(side: CompareSideInput, plan: ComparePlan, which: 'source' | 'target'): PageQuerySpec {
  return {
    dialect: side.adapter.dialect,
    table: side.table,
    keys: plan.keys.map((k) => ({ name: k[which], kind: k.kind })),
    values: plan.values.map((v) => v[which]),
  };
}

export async function runCompare(source: CompareSideInput, target: CompareSideInput, plan: ComparePlan, options: CompareOptions): Promise<CompareOutcome> {
  const started = Date.now();
  const nullable = plan.keys.some((k) => k.nullable);
  const nullKeys = nullable
    ? {
        source: await countNullKeys(source, plan.keys.map((k) => k.source), options),
        target: await countNullKeys(target, plan.keys.map((k) => k.target), options),
      }
    : { source: 0, target: 0 };
  const report = () => options.onProgress?.(sourceCursor.read, targetCursor.read);
  const sourceCursor = pagedCursor(source.adapter, pageSpec(source, plan, 'source'), options, report);
  const targetCursor = pagedCursor(target.adapter, pageSpec(target, plan, 'target'), options, report);
  const diff = await mergeDiff(sourceCursor, targetCursor, {
    keyKinds: plan.keys.map((k) => k.kind),
    valueKinds: plan.values.map((v) => v.kind),
  }, options.signal);
  return { ...diff, nullKeys, durationMs: Date.now() - started };
}
