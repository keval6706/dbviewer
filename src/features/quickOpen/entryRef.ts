/** The identity of a catalog entry inside a `datastudio-object:` URI. Pure, unit-tested. */
import type { RoutineInfo } from '../../adapters/types';
import type { EntryKind } from './model';

export interface EntryRef {
  readonly connectionId: string;
  readonly database?: string;
  readonly kind: EntryKind;
  readonly schema: string;
  readonly name: string;
  readonly signature?: string;
  readonly routineKind?: RoutineInfo['kind'];
}

const KINDS: readonly EntryKind[] = ['table', 'view', 'materializedView', 'foreignTable', 'routine', 'sequence'];
const ROUTINE_KINDS: readonly RoutineInfo['kind'][] = ['function', 'procedure', 'aggregate', 'window'];

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Parses the JSON query of a definition URI; anything malformed gives undefined. */
export function parseEntryRef(query: string): EntryRef | undefined {
  let value: unknown;
  try {
    value = JSON.parse(query);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  const kind = KINDS.find((k) => k === raw.kind);
  if (!kind || !nonEmpty(raw.connectionId) || !nonEmpty(raw.schema) || !nonEmpty(raw.name)) return undefined;
  const routineKind = ROUTINE_KINDS.find((k) => k === raw.routineKind);
  return {
    connectionId: raw.connectionId,
    ...(nonEmpty(raw.database) ? { database: raw.database } : {}),
    kind,
    schema: raw.schema,
    name: raw.name,
    ...(typeof raw.signature === 'string' ? { signature: raw.signature } : {}),
    ...(routineKind ? { routineKind } : {}),
  };
}
