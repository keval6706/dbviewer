/** Builds a tree from SQLite `EXPLAIN QUERY PLAN` rows (id, parent, notused, detail). */
import type { CellValue } from '../../shared/types';
import { num, type PlanDraft } from './planTree';

interface Row {
  readonly id: number;
  readonly parent: number;
  readonly detail: string;
}

function toRows(columns: readonly string[], rows: readonly (readonly CellValue[])[]): Row[] {
  const at = (name: string) => columns.findIndex((c) => c.toLowerCase() === name);
  const id = at('id');
  const parent = at('parent');
  const detail = at('detail');
  if (id < 0 || parent < 0 || detail < 0) {
    throw new Error('SQLite returned a query plan without id, parent and detail columns.');
  }
  return rows.map((r) => ({ id: num(r[id]) ?? 0, parent: num(r[parent]) ?? 0, detail: String(r[detail] ?? '') }));
}

function nodeOf(row: Row, all: readonly Row[]): PlanDraft {
  const scan = /^(?:SCAN|SEARCH)\s+(?:TABLE\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(row.detail);
  const index = /USING (?:COVERING )?INDEX (\S+)/i.exec(row.detail)?.[1] ?? (/USING INTEGER PRIMARY KEY/i.test(row.detail) ? 'INTEGER PRIMARY KEY' : null);
  return {
    operation: row.detail,
    relation: scan ? (scan[2] ? `${scan[1]} ${scan[2]}` : scan[1]) : null,
    index,
    children: all.filter((r) => r.parent === row.id && r.id !== row.id).map((r) => nodeOf(r, all)),
  };
}

export function parseSqlitePlan(columns: readonly string[], rows: readonly (readonly CellValue[])[]): PlanDraft {
  const all = toRows(columns, rows);
  const ids = new Set(all.map((r) => r.id));
  // Top-level rows have parent 0; a parent id that is missing also makes a row top-level.
  const top = all.filter((r) => r.parent === 0 || !ids.has(r.parent));
  return { operation: 'Query plan', children: top.map((r) => nodeOf(r, all)) };
}
