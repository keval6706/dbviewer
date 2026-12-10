import { describe, expect, it } from 'vitest';
import { safeFileName, validateSvg } from '../../src/features/erd/exportFile';
import { buildErdModel, capTables, isDiagramTable, type LoadedTable } from '../../src/features/erd/model';
import { erdTableId, type ErdModel } from '../../src/shared/erdProtocol';
import { edgeSides, matchTables, neighbourhood, tableLabel, visibleTableIds } from '../../webview-ui/features/erd/graph';
import { buildSvg, edgePath, escapeXml, type PlacedTable, type SvgColors } from '../../webview-ui/features/erd/svgExport';

const col = (name: string, isPrimaryKey = false) => ({ name, dataType: 'integer', nullable: !isPrimaryKey, isPrimaryKey, defaultValue: null });
const fk = (name: string, columns: string[], refSchema: string, refTable: string, refColumns: string[]) => ({
  name, columns, refSchema, refTable, refColumns, onUpdate: 'NO ACTION', onDelete: 'CASCADE',
});

const loaded: LoadedTable[] = [
  { info: { schema: 'app', name: 'customers', kind: 'table' }, columns: [col('id', true)], foreignKeys: [] },
  {
    info: { schema: 'app', name: 'orders', kind: 'table' },
    columns: [col('id', true), col('customer_id')],
    foreignKeys: [fk('orders_customer_fk', ['customer_id'], 'app', 'customers', ['id']), fk('orders_gone_fk', ['id'], 'other', 'gone', ['id'])],
  },
  { info: { schema: 'billing', name: 'invoices', kind: 'table' }, columns: [col('order_id')], foreignKeys: [fk('inv_order', ['order_id'], 'app', 'orders', ['id'])] },
  { info: { schema: 'app', name: 'lonely', kind: 'table' }, columns: [], foreignKeys: [] },
];

const model: ErdModel = buildErdModel({ title: 'ER', dialect: 'postgres', schemas: ['app', 'billing'], tables: loaded, totalTables: 4 });
const id = erdTableId;

describe('buildErdModel', () => {
  it('marks key columns and keeps only relations whose target is drawn', () => {
    const orders = model.tables.find((t) => t.name === 'orders')!;
    expect(orders.columns).toEqual([
      { name: 'id', dataType: 'integer', nullable: false, primaryKey: true, foreignKey: true },
      { name: 'customer_id', dataType: 'integer', nullable: true, primaryKey: false, foreignKey: true },
    ]);
    expect(model.relations.map((r) => r.name)).toEqual(['orders_customer_fk', 'inv_order']);
    expect(model.relations[0]).toMatchObject({ sourceTable: id('app', 'orders'), targetTable: id('app', 'customers'), sourceColumns: ['customer_id'] });
    expect(model.warnings).toEqual([]);
  });

  it('warns when tables were left out', () => {
    const capped = buildErdModel({ title: 'ER', dialect: 'mysql', schemas: ['app'], tables: loaded.slice(0, 2), totalTables: 900 });
    expect(capped.warnings[0]).toContain('first 2 of 900');
  });

  it('gives unambiguous ids for names with dots', () => {
    expect(erdTableId('a.b', 'c')).not.toBe(erdTableId('a', 'b.c'));
  });
});

describe('capTables and isDiagramTable', () => {
  it('keeps the first tables', () => {
    expect(capTables([1, 2, 3, 4], 3)).toEqual({ kept: [1, 2, 3], dropped: 1 });
    expect(capTables([1], 0)).toEqual({ kept: [1], dropped: 0 });
  });
  it('draws tables and foreign tables, not views', () => {
    expect(isDiagramTable({ schema: 's', name: 'v', kind: 'view' })).toBe(false);
    expect(isDiagramTable({ schema: 's', name: 'f', kind: 'foreignTable' })).toBe(true);
  });
});

describe('view filters', () => {
  it('finds neighbours in both directions', () => {
    expect(neighbourhood(model, id('app', 'orders'))).toEqual(new Set([id('app', 'orders'), id('app', 'customers'), id('billing', 'invoices')]));
  });

  it('filters by schema and focus', () => {
    expect(visibleTableIds(model, { schemas: ['billing'], focus: null })).toEqual(new Set([id('billing', 'invoices')]));
    expect(visibleTableIds(model, { schemas: [], focus: null }).size).toBe(4);
    expect(visibleTableIds(model, { schemas: [], focus: id('app', 'customers') })).toEqual(new Set([id('app', 'customers'), id('app', 'orders')]));
    expect(visibleTableIds(model, { schemas: [], focus: 'nope' }).size).toBe(4);
  });

  it('matches table names ignoring case', () => {
    expect(matchTables(model, 'ORD')).toEqual(new Set([id('app', 'orders')]));
    expect(matchTables(model, 'billing.')).toEqual(new Set([id('billing', 'invoices')]));
    expect(matchTables(model, '  ').size).toBe(0);
  });

  it('labels tables with their schema only when several are shown', () => {
    expect(tableLabel(model, model.tables[0])).toBe('app.customers');
    expect(tableLabel({ ...model, schemas: ['app'] }, model.tables[0])).toBe('customers');
  });

  it('picks edge sides that face each other', () => {
    expect(edgeSides(500, 100)).toEqual({ source: 'left', target: 'right' });
    expect(edgeSides(100, 500)).toEqual({ source: 'right', target: 'left' });
  });
});

const colors: SvgColors = { background: '#1e1e1e', node: '#252526', header: '#333', border: '#444', text: '#ccc', muted: '#888', edge: '#777', key: 'gold' };

describe('buildSvg', () => {
  const placedTables: PlacedTable[] = model.tables.map((t, i) => ({ id: t.id, label: t.name, columns: t.columns, x: i * 300, y: 0, width: 220, height: 100 }));

  it('draws every table and relation as a valid standalone SVG', () => {
    const svg = buildSvg(placedTables, model.relations, colors);
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg.match(/<rect /g)?.length).toBe(1 + placedTables.length);
    expect(svg.match(/marker-end/g)?.length).toBe(model.relations.length);
    expect(svg).toContain('>customers<');
    expect(validateSvg(svg)).toBe(svg);
  });

  it('escapes names and refuses unsafe colors', () => {
    const evil: PlacedTable = { ...placedTables[0], label: '<script>alert(1)</script>' };
    const svg = buildSvg([evil], [], { ...colors, text: 'red" onload="x' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toContain('onload');
    expect(validateSvg(svg)).toBe(svg);
    expect(escapeXml(`a&b"'`)).toBe('a&amp;b&quot;&apos;');
  });

  it('handles an empty diagram', () => {
    expect(buildSvg([], [], colors)).toContain('<svg');
  });

  it('routes edges from facing sides', () => {
    const left = placedTables[0];
    const right = { ...placedTables[1], x: 600 };
    expect(edgePath(right, 'customer_id', left, 'id').startsWith(`M${right.x},`)).toBe(true);
    expect(edgePath(left, 'id', right, 'customer_id').startsWith(`M${left.x + left.width},`)).toBe(true);
  });
});

describe('export validation', () => {
  it('refuses non-SVG and scripted content', () => {
    expect(validateSvg('<html></html>')).toBeNull();
    expect(validateSvg('<svg><script>x</script></svg>')).toBeNull();
    expect(validateSvg('<svg><rect onclick="x"/></svg>')).toBeNull();
    expect(validateSvg('<svg><foreignObject/></svg>')).toBeNull();
    expect(validateSvg(42)).toBeNull();
    expect(validateSvg('<svg><text>on = x</text></svg>')).not.toBeNull();
  });

  it('makes safe file names', () => {
    expect(safeFileName('prod · public/ER:1')).toBe('prod · public_ER_1.svg');
    expect(safeFileName('..')).toBe('er-diagram.svg');
    expect(safeFileName('a.svg')).toBe('a.svg');
  });
});
