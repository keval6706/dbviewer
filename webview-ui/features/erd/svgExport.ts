/**
 * Builds a standalone SVG of the diagram as currently laid out. Pure (no DOM), unit-tested.
 * React Flow draws tables as HTML, which most SVG viewers cannot show inside <foreignObject>,
 * so the export redraws tables as plain SVG shapes and text.
 */
import type { ErdColumn, ErdRelation } from '../../../src/shared/erdProtocol';
import { relationLabel } from './graph';
import { HEADER_HEIGHT, ROW_HEIGHT } from './layout';

export interface PlacedTable {
  readonly id: string;
  readonly label: string;
  readonly columns: readonly ErdColumn[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SvgColors {
  readonly background: string;
  readonly node: string;
  readonly header: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly edge: string;
  readonly key: string;
}

const PADDING = 40;
const FONT = 'Segoe UI, Helvetica, Arial, sans-serif';

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch] ?? ch);
}

/** Only plain color values reach the SVG; anything else falls back, so no markup can be injected. */
function safeColor(value: string, fallback: string): string {
  const v = value.trim();
  return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\)|[a-z]+)$/i.test(v) ? v : fallback;
}

function rowCenter(table: PlacedTable, column: string): number {
  const index = Math.max(0, table.columns.findIndex((c) => c.name === column));
  return table.y + HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

interface EdgeEnds {
  readonly sx: number;
  readonly sy: number;
  readonly tx: number;
  readonly ty: number;
  readonly leftToRight: boolean;
}

function edgeEnds(source: PlacedTable, sourceColumn: string, target: PlacedTable, targetColumn: string): EdgeEnds {
  const leftToRight = source.x + source.width / 2 <= target.x + target.width / 2;
  return {
    sx: leftToRight ? source.x + source.width : source.x,
    tx: leftToRight ? target.x : target.x + target.width,
    sy: rowCenter(source, sourceColumn),
    ty: rowCenter(target, targetColumn),
    leftToRight,
  };
}

/** A curved path from the referencing column to the referenced one, leaving from the facing sides. */
export function edgePath(source: PlacedTable, sourceColumn: string, target: PlacedTable, targetColumn: string): string {
  const { sx, sy, tx, ty, leftToRight } = edgeEnds(source, sourceColumn, target, targetColumn);
  const bend = Math.max(40, Math.abs(tx - sx) / 2) * (leftToRight ? 1 : -1);
  const r = (n: number) => Math.round(n * 10) / 10;
  return `M${r(sx)},${r(sy)} C${r(sx + bend)},${r(sy)} ${r(tx - bend)},${r(ty)} ${r(tx)},${r(ty)}`;
}

function tableSvg(t: PlacedTable, c: SvgColors): string {
  const rows = t.columns.map((col, i) => {
    const y = t.y + HEADER_HEIGHT + i * ROW_HEIGHT + ROW_HEIGHT / 2 + 4;
    const marker = col.primaryKey ? 'PK' : col.foreignKey ? 'FK' : '';
    const name = escapeXml(col.name) + (col.nullable ? '' : ' *');
    return [
      marker ? `<text x="${t.x + 8}" y="${y}" font-size="9" font-weight="700" fill="${c.key}">${marker}</text>` : '',
      `<text x="${t.x + 28}" y="${y}" font-size="12" fill="${c.text}">${name}</text>`,
      `<text x="${t.x + t.width - 8}" y="${y}" font-size="11" text-anchor="end" fill="${c.muted}">${escapeXml(col.dataType)}</text>`,
    ].join('');
  });
  return [
    `<g>`,
    `<rect x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" rx="6" fill="${c.node}" stroke="${c.border}"/>`,
    `<path d="M${t.x},${t.y + HEADER_HEIGHT} V${t.y + 6} Q${t.x},${t.y} ${t.x + 6},${t.y} H${t.x + t.width - 6} Q${t.x + t.width},${t.y} ${t.x + t.width},${t.y + 6} V${t.y + HEADER_HEIGHT} Z" fill="${c.header}" stroke="${c.border}"/>`,
    `<text x="${t.x + 10}" y="${t.y + HEADER_HEIGHT / 2 + 5}" font-size="13" font-weight="600" fill="${c.text}">${escapeXml(t.label)}</text>`,
    ...rows,
    `</g>`,
  ].join('\n');
}

export function buildSvg(tables: readonly PlacedTable[], relations: readonly ErdRelation[], colors: SvgColors): string {
  const c: SvgColors = {
    background: safeColor(colors.background, '#ffffff'),
    node: safeColor(colors.node, '#ffffff'),
    header: safeColor(colors.header, '#eeeeee'),
    border: safeColor(colors.border, '#999999'),
    text: safeColor(colors.text, '#222222'),
    muted: safeColor(colors.muted, '#777777'),
    edge: safeColor(colors.edge, '#888888'),
    key: safeColor(colors.key, '#b58900'),
  };
  if (tables.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="${c.background}"/></svg>`;
  }
  const minX = Math.min(...tables.map((t) => t.x)) - PADDING;
  const minY = Math.min(...tables.map((t) => t.y)) - PADDING;
  const maxX = Math.max(...tables.map((t) => t.x + t.width)) + PADDING;
  const maxY = Math.max(...tables.map((t) => t.y + t.height)) + PADDING;
  const width = Math.ceil(maxX - minX);
  const height = Math.ceil(maxY - minY);
  const byId = new Map(tables.map((t) => [t.id, t]));
  const edges = relations.flatMap((r) => {
    const source = byId.get(r.sourceTable);
    const target = byId.get(r.targetTable);
    if (!source || !target) return [];
    const d = edgePath(source, r.sourceColumns[0] ?? '', target, r.targetColumns[0] ?? '');
    const path = `<path d="${d}" fill="none" stroke="${c.edge}" stroke-width="1.5" marker-end="url(#erd-arrow)"/>`;
    const label = relationLabel(r);
    if (!label) return [path];
    // Composite keys: the curve is symmetric, so its midpoint is halfway between the ends.
    const ends = edgeEnds(source, r.sourceColumns[0] ?? '', target, r.targetColumns[0] ?? '');
    const x = Math.round(((ends.sx + ends.tx) / 2) * 10) / 10;
    const y = Math.round(((ends.sy + ends.ty) / 2) * 10) / 10;
    return [
      path,
      `<text x="${x}" y="${y - 4}" font-size="10" text-anchor="middle" fill="${c.muted}" stroke="${c.background}" stroke-width="3" paint-order="stroke">${escapeXml(label)}</text>`,
    ];
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}" font-family="${FONT}">`,
    `<defs><marker id="erd-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${c.edge}"/></marker></defs>`,
    `<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${c.background}"/>`,
    ...edges,
    ...tables.map((t) => tableSvg(t, c)),
    `</svg>`,
  ].join('\n');
}

/** Width and height of an SVG made by buildSvg, read from its root element. */
export function svgSize(svg: string): { readonly width: number; readonly height: number } {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const width = Number(/\swidth="(\d+(?:\.\d+)?)"/.exec(root)?.[1] ?? 0);
  const height = Number(/\sheight="(\d+(?:\.\d+)?)"/.exec(root)?.[1] ?? 0);
  return { width, height };
}
