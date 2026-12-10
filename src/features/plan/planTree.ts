/** Building blocks shared by the per-dialect plan parsers. Pure; no vscode imports. */
import type { PlanDetail, PlanNode } from '../../shared/planProtocol';

/** A plan node before ids are assigned. */
export interface PlanDraft {
  readonly operation: string;
  readonly relation?: string | null;
  readonly index?: string | null;
  readonly estimatedRows?: number | null;
  readonly estimatedCost?: number | null;
  readonly actualRows?: number | null;
  readonly actualTimeMs?: number | null;
  readonly loops?: number | null;
  readonly details?: readonly PlanDetail[];
  readonly children?: readonly PlanDraft[];
}

/** A number from a number or a numeric string ("14409.58"); null otherwise. */
export function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Arrays and objects of scalars only, which read well as one detail line. */
export function isScalarish(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return true;
  return Array.isArray(value) && value.every((v) => v === null || typeof v !== 'object');
}

export function formatDetail(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Scalar entries of an object as details, minus the keys already shown elsewhere. */
export function scalarDetails(obj: Record<string, unknown>, skip: ReadonlySet<string>, prefix = ''): PlanDetail[] {
  return Object.entries(obj)
    .filter(([key, value]) => !skip.has(key) && value !== undefined && isScalarish(value))
    .map(([key, value]) => ({ key: `${prefix}${key}`, value: formatDetail(value) }));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Fills in defaults and ids ("0", "0.0", "0.1", …) depth first. */
export function finalize(draft: PlanDraft, id = '0'): PlanNode {
  return {
    id,
    operation: draft.operation,
    relation: draft.relation ?? null,
    index: draft.index ?? null,
    estimatedRows: draft.estimatedRows ?? null,
    estimatedCost: draft.estimatedCost ?? null,
    actualRows: draft.actualRows ?? null,
    actualTimeMs: draft.actualTimeMs ?? null,
    loops: draft.loops ?? null,
    details: draft.details ?? [],
    children: (draft.children ?? []).map((child, i) => finalize(child, `${id}.${i}`)),
  };
}

/** Every node of the tree, parents before children. */
export function flatten(node: PlanNode): PlanNode[] {
  return [node, ...node.children.flatMap(flatten)];
}
