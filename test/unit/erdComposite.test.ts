import { describe, expect, it } from 'vitest';
import { buildErdModel, type LoadedTable } from '../../src/features/erd/model';
import { erdTableId } from '../../src/shared/erdProtocol';
import { relationColumns, relationLabel } from '../../webview-ui/features/erd/graph';
import { MAX_CANVAS_AREA, MAX_CANVAS_SIDE, pngScale } from '../../webview-ui/features/erd/pngScale';
import { buildSvg, svgSize, type PlacedTable, type SvgColors } from '../../webview-ui/features/erd/svgExport';

const col = (name: string) => ({ name, dataType: 'integer', nullable: false, isPrimaryKey: false, defaultValue: null });
const tables: LoadedTable[] = [
  { info: { schema: 'app', name: 'lines', kind: 'table' }, columns: [col('order_id'), col('line_no'), col('qty')], foreignKeys: [] },
  {
    info: { schema: 'app', name: 'notes', kind: 'table' },
    columns: [col('id'), col('order_id'), col('line_no')],
    foreignKeys: [
      { name: 'notes_line_fk', columns: ['order_id', 'line_no'], refSchema: 'app', refTable: 'lines', refColumns: ['order_id', 'line_no'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { name: 'notes_self_fk', columns: ['id'], refSchema: 'app', refTable: 'notes', refColumns: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
    ],
  },
];
const model = buildErdModel({ title: 'ER', dialect: 'postgres', schemas: ['app'], tables, totalTables: 2 });
const composite = model.relations.find((r) => r.name === 'notes_line_fk')!;
const single = model.relations.find((r) => r.name === 'notes_self_fk')!;

describe('composite foreign keys', () => {
  it('are one relation with every column pair, labelled with all pairs', () => {
    expect(model.relations.filter((r) => r.name === 'notes_line_fk')).toHaveLength(1);
    expect(relationLabel(composite)).toBe('order_id → order_id, line_no → line_no');
    expect(relationLabel(single)).toBeUndefined();
  });

  it('highlight every involved column on both tables', () => {
    const columns = relationColumns(model, new Set([composite.id]));
    expect([...(columns.get(erdTableId('app', 'notes')) ?? [])]).toEqual(['order_id', 'line_no']);
    expect([...(columns.get(erdTableId('app', 'lines')) ?? [])]).toEqual(['order_id', 'line_no']);
    expect(relationColumns(model, new Set()).size).toBe(0);
  });

  it('are labelled in the SVG export', () => {
    const colors: SvgColors = { background: '#fff', node: '#eee', header: '#ddd', border: '#999', text: '#000', muted: '#777', edge: '#888', key: '#b58900' };
    const placed: PlacedTable[] = model.tables.map((t, i) => ({ id: t.id, label: t.name, columns: t.columns, x: i * 400, y: 0, width: 200, height: 120 }));
    const svg = buildSvg(placed, model.relations, colors);
    expect(svg).toContain('order_id → order_id, line_no → line_no</text>');
    expect(svgSize(svg)).toEqual({ width: 680, height: 200 });
  });
});

describe('PNG export scale', () => {
  it('is 2x for ordinary diagrams', () => {
    expect(pngScale(1200, 800)).toBe(2);
  });

  it('shrinks so the canvas stays within browser limits', () => {
    const wide = pngScale(20_000, 500);
    expect(20_000 * wide).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    const huge = pngScale(12_000, 12_000);
    expect(12_000 * huge * 12_000 * huge).toBeLessThanOrEqual(MAX_CANVAS_AREA + 1);
    expect(pngScale(0, 10)).toBe(2);
  });
});
