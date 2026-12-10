/**
 * Parses MySQL's text plan tree, as printed by `EXPLAIN ANALYZE` and `EXPLAIN FORMAT=TREE`:
 *
 *   -> Sort: `sum(v)`  (actual time=0.0595..0.0597 rows=2 loops=1)
 *       -> Filter: (a.v > 1)  (cost=0.55 rows=1) (actual time=0.0205..0.0223 rows=2 loops=1)
 *           -> Table scan on a  (cost=0.55 rows=3) (actual time=0.00583..0.00792 rows=3 loops=1)
 */
import type { PlanDetail } from '../../shared/planProtocol';
import { num, type PlanDraft } from './planTree';

interface MutableNode {
  readonly depth: number;
  operation: string;
  relation: string | null;
  index: string | null;
  estimatedRows: number | null;
  estimatedCost: number | null;
  actualRows: number | null;
  actualTimeMs: number | null;
  loops: number | null;
  details: PlanDetail[];
  children: MutableNode[];
}

const NUMBER = '([\\d.]+(?:e[+-]?\\d+)?)';
const ESTIMATE = new RegExp(`\\s*\\((?:cost=${NUMBER}\\s+)?rows=${NUMBER}\\)`, 'i');
const ACTUAL = new RegExp(`\\s*\\(actual time=${NUMBER}\\.\\.${NUMBER} rows=${NUMBER} loops=${NUMBER}\\)`, 'i');
const NEVER = /\s*\(never executed\)/i;

/** Parses one "-> …" line; the text before the figures becomes the operation. */
function parseLine(depth: number, text: string): MutableNode {
  const estimate = ESTIMATE.exec(text);
  const actual = ACTUAL.exec(text);
  const never = NEVER.test(text);
  const label = text.replace(ACTUAL, '').replace(ESTIMATE, '').replace(NEVER, '').trim();
  // "Filter: (a.v > 1)" → operation "Filter" with the condition as a detail.
  const colon = /^([^:(`]+):\s+(.+)$/.exec(label);
  const operation = colon ? colon[1].trim() : label;
  const details: PlanDetail[] = colon ? [{ key: 'Condition', value: colon[2] }] : [];
  return {
    depth,
    operation,
    relation: /\bon\s+(`[^`]+`|[\w$.]+)/i.exec(operation)?.[1]?.replace(/`/g, '') ?? null,
    index: /\busing\s+(`[^`]+`|[\w$]+)/i.exec(operation)?.[1]?.replace(/`/g, '') ?? null,
    estimatedRows: estimate ? num(estimate[2]) : null,
    estimatedCost: estimate ? num(estimate[1]) : null,
    actualRows: actual ? num(actual[3]) : never ? 0 : null,
    actualTimeMs: actual ? num(actual[2]) : never ? 0 : null,
    loops: actual ? num(actual[4]) : never ? 0 : null,
    details: never ? [{ key: 'Note', value: 'Never executed' }, ...details] : details,
    children: [],
  };
}

function freeze(node: MutableNode): PlanDraft {
  const { depth: _depth, children, ...rest } = node;
  return { ...rest, children: children.map(freeze) };
}

export function parseMysqlTreePlan(raw: string): PlanDraft {
  const roots: MutableNode[] = [];
  const stack: MutableNode[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = /^(\s*)->\s?(.*)$/.exec(line);
    if (!match) {
      // A wrapped continuation of the previous operation.
      const last = stack[stack.length - 1];
      if (last && line.trim()) last.details.push({ key: 'More', value: line.trim() });
      continue;
    }
    const node = parseLine(match[1].length, match[2]);
    while (stack.length && stack[stack.length - 1].depth >= node.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  if (roots.length === 0) {
    throw new Error('MySQL returned a plan in an unexpected shape.');
  }
  return roots.length === 1 ? freeze(roots[0]) : { operation: 'Query', children: roots.map(freeze) };
}
