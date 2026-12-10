/**
 * Automatic layout for the ER diagram. Pure functions (no DOM), unit-tested.
 *
 * Tables joined by foreign keys are laid out in layers: a table sits to the right of the tables
 * it references, so arrows mostly point left. Each connected group is laid out on its own and the
 * groups are packed in rows; tables without any foreign key go in a grid underneath.
 */

export interface LayoutNode {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

/** `source` references `target` (a foreign key). */
export interface LayoutEdge {
  readonly source: string;
  readonly target: string;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export const HEADER_HEIGHT = 34;
export const ROW_HEIGHT = 22;
const LAYER_GAP = 90;
const NODE_GAP = 32;
const GROUP_GAP = 140;
const CHAR_WIDTH = 7.2;

/** Size a table node will roughly take, before the browser has measured it. */
export function estimateTableSize(name: string, columns: readonly { readonly name: string; readonly dataType: string }[]): Size {
  const widest = Math.max(name.length + 4, ...columns.map((c) => c.name.length + c.dataType.length + 6));
  const width = Math.min(380, Math.max(180, Math.round(widest * CHAR_WIDTH + 40)));
  return { width, height: HEADER_HEIGHT + Math.max(1, columns.length) * ROW_HEIGHT + 8 };
}

function cleanEdges(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): LayoutEdge[] {
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  return edges.filter((e) => {
    const key = JSON.stringify([e.source, e.target]);
    if (e.source === e.target || !ids.has(e.source) || !ids.has(e.target) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** Connected groups (ignoring edge direction), in the order their first node appears. */
export function connectedGroups(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): string[][] {
  const neighbours = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    neighbours.get(e.source)?.push(e.target);
    neighbours.get(e.target)?.push(e.source);
  }
  const visited = new Set<string>();
  const groups: string[][] = [];
  for (const node of nodes) {
    if (visited.has(node.id)) continue;
    const group: string[] = [];
    const stack = [node.id];
    visited.add(node.id);
    while (stack.length) {
      const id = stack.pop()!;
      group.push(id);
      for (const next of neighbours.get(id) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Layer of each node: 0 for tables that reference nothing, otherwise one more than the deepest
 * table they reference. Edges that close a cycle are ignored, so cycles still terminate.
 */
export function assignLayers(ids: readonly string[], edges: readonly LayoutEdge[]): Map<string, number> {
  const refs = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) refs.get(e.source)?.push(e.target);
  const layer = new Map<string, number>();
  const onPath = new Set<string>();
  const visit = (id: string): number => {
    const known = layer.get(id);
    if (known !== undefined) return known;
    onPath.add(id);
    let depth = 0;
    for (const target of refs.get(id) ?? []) {
      if (!onPath.has(target)) depth = Math.max(depth, visit(target) + 1);
    }
    onPath.delete(id);
    layer.set(id, depth);
    return depth;
  };
  ids.forEach(visit);
  return layer;
}

/** Reorders each layer by the average position of its neighbours, to cut edge crossings. */
function orderLayers(layers: string[][], edges: readonly LayoutEdge[]): string[][] {
  const neighbours = new Map<string, string[]>();
  for (const e of edges) {
    neighbours.set(e.source, [...(neighbours.get(e.source) ?? []), e.target]);
    neighbours.set(e.target, [...(neighbours.get(e.target) ?? []), e.source]);
  }
  let result = layers.map((l) => [...l]);
  for (let pass = 0; pass < 4; pass++) {
    const index = new Map<string, number>();
    result.forEach((l) => l.forEach((id, i) => index.set(id, i / Math.max(1, l.length - 1))));
    result = result.map((l) => {
      const score = (id: string, fallback: number): number => {
        const positions = (neighbours.get(id) ?? []).map((n) => index.get(n)).filter((v): v is number => v !== undefined);
        return positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : fallback;
      };
      return l
        .map((id, i) => ({ id, key: score(id, index.get(id) ?? i) }))
        .sort((a, b) => a.key - b.key)
        .map((entry) => entry.id);
    });
  }
  return result;
}

/** Splits a layer into sub-columns no taller than `maxHeight`. */
function splitColumns(ids: readonly string[], size: (id: string) => Size, maxHeight: number): string[][] {
  const columns: string[][] = [[]];
  let height = 0;
  for (const id of ids) {
    const h = size(id).height;
    if (columns[columns.length - 1].length && height + h > maxHeight) {
      columns.push([]);
      height = 0;
    }
    columns[columns.length - 1].push(id);
    height += h + NODE_GAP;
  }
  return columns;
}

interface Placed {
  readonly positions: ReadonlyMap<string, Point>;
  readonly width: number;
  readonly height: number;
}

function layoutGroup(ids: readonly string[], edges: readonly LayoutEdge[], size: (id: string) => Size, maxHeight: number): Placed {
  const groupIds = new Set(ids);
  const groupEdges = edges.filter((e) => groupIds.has(e.source));
  const layerOf = assignLayers(ids, groupEdges);
  const layerCount = Math.max(...ids.map((id) => layerOf.get(id) ?? 0)) + 1;
  const layers: string[][] = Array.from({ length: layerCount }, () => []);
  ids.forEach((id) => layers[layerOf.get(id) ?? 0].push(id));
  const columns = orderLayers(layers, groupEdges).flatMap((l) => splitColumns(l, size, maxHeight));

  const heights = columns.map((c) => c.reduce((sum, id) => sum + size(id).height, 0) + NODE_GAP * (c.length - 1));
  const height = Math.max(...heights);
  const positions = new Map<string, Point>();
  let x = 0;
  columns.forEach((column, i) => {
    const width = Math.max(...column.map((id) => size(id).width));
    let y = (height - heights[i]) / 2;
    for (const id of column) {
      positions.set(id, { x, y });
      y += size(id).height + NODE_GAP;
    }
    x += width + LAYER_GAP;
  });
  return { positions, width: x - LAYER_GAP, height };
}

function layoutGrid(ids: readonly string[], size: (id: string) => Size): Placed {
  const perRow = Math.max(1, Math.ceil(Math.sqrt(ids.length * 1.6)));
  const cellWidth = Math.max(...ids.map((id) => size(id).width)) + NODE_GAP;
  const positions = new Map<string, Point>();
  let y = 0;
  for (let start = 0; start < ids.length; start += perRow) {
    const row = ids.slice(start, start + perRow);
    row.forEach((id, i) => positions.set(id, { x: i * cellWidth, y }));
    y += Math.max(...row.map((id) => size(id).height)) + NODE_GAP;
  }
  return { positions, width: Math.min(ids.length, perRow) * cellWidth - NODE_GAP, height: y - NODE_GAP };
}

/** Places groups left to right, starting a new row once a row is wider than `maxWidth`. */
function pack(groups: readonly Placed[], maxWidth: number, top: number): { positions: Map<string, Point>; bottom: number } {
  const positions = new Map<string, Point>();
  let x = 0;
  let y = top;
  let rowHeight = 0;
  for (const group of groups) {
    if (x > 0 && x + group.width > maxWidth) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    group.positions.forEach((p, id) => positions.set(id, { x: p.x + x, y: p.y + y }));
    x += group.width + GROUP_GAP;
    rowHeight = Math.max(rowHeight, group.height);
  }
  return { positions, bottom: groups.length ? y + rowHeight : top };
}

/** Top-left position of every node. Deterministic: the same input always gives the same layout. */
export function layoutDiagram(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): Map<string, Point> {
  if (nodes.length === 0) return new Map();
  const sizes = new Map(nodes.map((n) => [n.id, { width: n.width, height: n.height }]));
  const size = (id: string): Size => sizes.get(id) ?? { width: 0, height: 0 };
  const valid = cleanEdges(nodes, edges);
  const area = nodes.reduce((sum, n) => sum + (n.width + LAYER_GAP) * (n.height + NODE_GAP), 0);
  const side = Math.sqrt(area);
  const maxHeight = Math.max(900, side * 1.1);

  const groups = connectedGroups(nodes, valid);
  const linked = groups.filter((g) => g.length > 1).map((g) => layoutGroup(g, valid, size, maxHeight));
  linked.sort((a, b) => b.width * b.height - a.width * a.height);
  const maxWidth = Math.max(side * 1.6, ...linked.map((g) => g.width));
  const packed = pack(linked, maxWidth, 0);

  const loners = groups.filter((g) => g.length === 1).map((g) => g[0]);
  const result = new Map(packed.positions);
  if (loners.length) {
    const top = linked.length ? packed.bottom + GROUP_GAP : 0;
    layoutGrid(loners, size).positions.forEach((p, id) => result.set(id, { x: p.x, y: p.y + top }));
  }
  return result;
}
