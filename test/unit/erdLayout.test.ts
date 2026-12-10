import { describe, expect, it } from 'vitest';
import {
  assignLayers,
  connectedGroups,
  estimateTableSize,
  HEADER_HEIGHT,
  layoutDiagram,
  ROW_HEIGHT,
  type LayoutNode,
  type Point,
} from '../../webview-ui/features/erd/layout';

const node = (id: string, width = 200, height = 100): LayoutNode => ({ id, width, height });

function overlaps(a: Point & LayoutNode, b: Point & LayoutNode): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function placed(nodes: readonly LayoutNode[], positions: Map<string, Point>): (Point & LayoutNode)[] {
  return nodes.map((n) => ({ ...n, ...positions.get(n.id)! }));
}

describe('estimateTableSize', () => {
  it('grows with the number of columns and stays within the width limits', () => {
    const small = estimateTableSize('t', [{ name: 'id', dataType: 'int' }]);
    expect(small).toEqual({ width: 180, height: HEADER_HEIGHT + ROW_HEIGHT + 8 });
    const wide = estimateTableSize('t', [{ name: 'x'.repeat(200), dataType: 'text' }]);
    expect(wide.width).toBe(380);
    expect(estimateTableSize('t', []).height).toBe(HEADER_HEIGHT + ROW_HEIGHT + 8);
    expect(estimateTableSize('t', Array.from({ length: 10 }, (_, i) => ({ name: `c${i}`, dataType: 'int' }))).height).toBe(HEADER_HEIGHT + 10 * ROW_HEIGHT + 8);
  });
});

describe('assignLayers', () => {
  it('puts referenced tables before the tables that reference them', () => {
    const layers = assignLayers(['orders', 'customers', 'items', 'products'], [
      { source: 'orders', target: 'customers' },
      { source: 'items', target: 'orders' },
      { source: 'items', target: 'products' },
    ]);
    expect(layers.get('customers')).toBe(0);
    expect(layers.get('products')).toBe(0);
    expect(layers.get('orders')).toBe(1);
    expect(layers.get('items')).toBe(2);
  });

  it('terminates on cycles and self-references', () => {
    const layers = assignLayers(['a', 'b', 'c'], [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'a' },
      { source: 'a', target: 'a' },
    ]);
    expect([...layers.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(new Set(layers.values()).size).toBeGreaterThan(1);
  });
});

describe('connectedGroups', () => {
  it('groups tables linked in either direction', () => {
    const groups = connectedGroups([node('a'), node('b'), node('c'), node('d')], [{ source: 'b', target: 'a' }, { source: 'c', target: 'b' }]);
    expect(groups).toEqual([['a', 'b', 'c'], ['d']]);
  });
});

describe('layoutDiagram', () => {
  it('returns nothing for an empty diagram', () => {
    expect(layoutDiagram([], []).size).toBe(0);
  });

  it('places every node without overlaps', () => {
    const nodes = Array.from({ length: 60 }, (_, i) => node(`t${i}`, 180 + (i % 5) * 30, 60 + (i % 7) * 40));
    const edges = nodes.slice(1, 40).map((n, i) => ({ source: n.id, target: nodes[Math.floor(i / 3)].id }));
    const positions = layoutDiagram(nodes, edges);
    expect(positions.size).toBe(nodes.length);
    const all = placed(nodes, positions);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        expect(overlaps(all[i], all[j]), `${all[i].id} overlaps ${all[j].id}`).toBe(false);
      }
    }
  });

  it('puts a referencing table to the right of the table it references', () => {
    const positions = layoutDiagram([node('orders'), node('customers')], [{ source: 'orders', target: 'customers' }]);
    expect(positions.get('orders')!.x).toBeGreaterThan(positions.get('customers')!.x);
  });

  it('puts tables without foreign keys below the linked groups', () => {
    const nodes = [node('a'), node('b'), node('lonely')];
    const positions = layoutDiagram(nodes, [{ source: 'b', target: 'a' }]);
    expect(positions.get('lonely')!.y).toBeGreaterThan(positions.get('a')!.y + 100);
  });

  it('ignores edges to unknown nodes and is deterministic', () => {
    const nodes = [node('a'), node('b'), node('c')];
    const edges = [{ source: 'a', target: 'missing' }, { source: 'b', target: 'a' }, { source: 'b', target: 'a' }];
    expect([...layoutDiagram(nodes, edges)]).toEqual([...layoutDiagram(nodes, edges)]);
  });

  it('wraps a very wide layer into several columns', () => {
    const hub = node('hub');
    const spokes = Array.from({ length: 40 }, (_, i) => node(`s${i}`, 200, 200));
    const positions = layoutDiagram([hub, ...spokes], spokes.map((s) => ({ source: s.id, target: 'hub' })));
    const xs = new Set(spokes.map((s) => positions.get(s.id)!.x));
    expect(xs.size).toBeGreaterThan(1);
  });
});
