import { describe, expect, it } from 'vitest';
import { columnPairs, isUniqueColumnSet, pickTables, relationCardinality } from '../../src/features/erd/cardinality';
import { buildErdModel, type LoadedTable } from '../../src/features/erd/model';
import { mermaidAttribute, mermaidEntity, mermaidType, toMermaid } from '../../src/features/erd/mermaid';
import { toPlantUml } from '../../src/features/erd/plantuml';
import { decodePngDataUrl, safeFileName } from '../../src/features/erd/exportFile';
import { erdTableId, type ErdModel } from '../../src/shared/erdProtocol';

const col = (name: string, dataType = 'integer', options: { pk?: boolean; nullable?: boolean } = {}) => ({
  name,
  dataType,
  nullable: options.nullable ?? !options.pk,
  isPrimaryKey: options.pk ?? false,
  defaultValue: null,
});
const fk = (name: string, columns: string[], refTable: string, refColumns: string[], refSchema = 'app') => ({
  name, columns, refSchema, refTable, refColumns, onUpdate: 'NO ACTION', onDelete: 'NO ACTION',
});

const tables: LoadedTable[] = [
  { info: { schema: 'app', name: 'customers', kind: 'table' }, columns: [col('id', 'integer', { pk: true }), col('full name', 'character varying(100)')], foreignKeys: [] },
  {
    info: { schema: 'app', name: 'orders', kind: 'table' },
    columns: [col('id', 'bigint', { pk: true }), col('customer_id', 'integer', { nullable: false }), col('created', 'timestamp with time zone')],
    foreignKeys: [fk('orders_customer_fk', ['customer_id'], 'customers', ['id'])],
  },
  {
    info: { schema: 'app', name: 'Order Lines', kind: 'table' },
    columns: [col('order_id', 'bigint', { pk: true }), col('line_no', 'integer', { pk: true }), col('price', 'numeric(10,2)')],
    foreignKeys: [fk('lines_order_fk', ['order_id'], 'orders', ['id'])],
  },
  {
    info: { schema: 'app', name: 'line_notes', kind: 'table' },
    columns: [col('order_id', 'bigint'), col('line_no', 'integer'), col('tags', 'text[]')],
    foreignKeys: [fk('notes_line_fk', ['order_id', 'line_no'], 'Order Lines', ['order_id', 'line_no'])],
    uniqueKeys: [['order_id', 'line_no']],
  },
];

const model: ErdModel = buildErdModel({ title: 'ER', dialect: 'postgres', schemas: ['app'], tables, totalTables: tables.length });
const table = (name: string) => model.tables.find((t) => t.name === name)!;
const relation = (name: string) => model.relations.find((r) => r.name === name)!;

describe('cardinality', () => {
  it('collects the primary key and unique indexes as unique keys', () => {
    expect(table('Order Lines').uniqueKeys).toEqual([['order_id', 'line_no']]);
    expect(table('line_notes').uniqueKeys).toEqual([['order_id', 'line_no']]);
    expect(isUniqueColumnSet(table('orders'), ['customer_id'])).toBe(false);
    expect(isUniqueColumnSet(table('orders'), ['id', 'customer_id'])).toBe(true);
  });

  it('is exactly one to many for a NOT NULL, non-unique foreign key', () => {
    expect(relationCardinality(table('orders'), relation('orders_customer_fk'))).toEqual({ parent: '||', child: 'o{' });
  });

  it('is zero-or-one to zero-or-one for a nullable unique foreign key', () => {
    expect(relationCardinality(table('line_notes'), relation('notes_line_fk'))).toEqual({ parent: '|o', child: 'o|' });
  });

  it('lists every column pair of a composite key', () => {
    expect(columnPairs(relation('notes_line_fk'))).toBe('order_id → order_id, line_no → line_no');
  });

  it('keeps only the picked tables and the relations between them', () => {
    const picked = pickTables(model, [erdTableId('app', 'orders'), erdTableId('app', 'customers')]);
    expect(picked.tables.map((t) => t.name)).toEqual(['customers', 'orders']);
    expect(picked.relations.map((r) => r.name)).toEqual(['orders_customer_fk']);
    expect(pickTables(model, [])).toBe(model);
  });
});

describe('Mermaid export', () => {
  it('quotes names that are not plain identifiers', () => {
    expect(mermaidEntity('orders')).toBe('orders');
    expect(mermaidEntity('Order Lines')).toBe('"Order Lines"');
    expect(mermaidEntity('app.orders')).toBe('"app.orders"');
    expect(mermaidEntity('say "hi"')).toBe(`"say 'hi'"`);
    expect(mermaidAttribute('full name')).toBe('full_name');
    expect(mermaidAttribute('1st')).toBe('_1st');
  });

  it('maps SQL types to single words', () => {
    expect(mermaidType('character varying(255)')).toBe('varchar');
    expect(mermaidType('timestamp with time zone')).toBe('timestamptz');
    expect(mermaidType('timestamp(3) without time zone')).toBe('timestamp');
    expect(mermaidType('double precision')).toBe('double');
    expect(mermaidType('numeric(10,2)')).toBe('numeric');
    expect(mermaidType('text[]')).toBe('text_array');
    expect(mermaidType('INT UNSIGNED')).toBe('int_unsigned');
    expect(mermaidType('')).toBe('unknown');
  });

  it('writes entities with PK/FK markers and crow-foot relations', () => {
    const text = toMermaid(model);
    expect(text.startsWith('erDiagram\n')).toBe(true);
    expect(text).toContain('  orders {\n    bigint id PK\n    integer customer_id FK "not null"\n    timestamptz created\n  }');
    expect(text).toContain('    varchar full_name "full name"');
    expect(text).toContain('  "Order Lines" {\n    bigint order_id PK, FK\n    integer line_no PK');
    expect(text).toContain('  customers ||--o{ orders : "orders_customer_fk (customer_id → id)"');
    expect(text).toContain('  orders ||--o{ "Order Lines" : "lines_order_fk (order_id → id)"');
    expect(text).toContain('  "Order Lines" |o--o| line_notes : "notes_line_fk (order_id → order_id, line_no → line_no)"');
    expect(text).toContain('    text_array tags');
  });

  it('qualifies names when the diagram spans several schemas', () => {
    const multi = { ...model, schemas: ['app', 'billing'] };
    expect(toMermaid(multi)).toContain('"app.customers" ||--o{ "app.orders"');
  });
});

describe('PlantUML export', () => {
  it('writes IE entities with keys above the separator and mandatory markers', () => {
    const text = toPlantUml(model);
    expect(text.startsWith('@startuml\nhide circle\n')).toBe(true);
    expect(text.trimEnd().endsWith('@enduml')).toBe(true);
    expect(text).toContain('entity "orders" as e2 {\n  * id : bigint <<PK>>\n  --\n  * customer_id : integer <<FK>>\n  created : timestamp with time zone\n}');
    expect(text).toContain('entity "Order Lines" as e3 {\n  * order_id : bigint <<PK>> <<FK>>\n  * line_no : integer <<PK>>\n  --\n  price : numeric(10,2)\n}');
    expect(text).toContain('e1 ||--o{ e2 : orders_customer_fk (customer_id → id)');
    expect(text).toContain('e3 |o--o| e4 : notes_line_fk (order_id → order_id, line_no → line_no)');
  });

  it('never lets quotes or newlines break the syntax', () => {
    const odd = buildErdModel({
      title: 'ER', dialect: 'sqlite', schemas: ['main'], totalTables: 1,
      tables: [{ info: { schema: 'main', name: 'a"b\nc', kind: 'table' }, columns: [col('x\ny', 'text')], foreignKeys: [] }],
    });
    const text = toPlantUml(odd);
    expect(text).toContain(`entity "a'b c" as e1 {`);
    expect(text).toContain('  x y : text');
    expect(toMermaid(odd)).toContain(`  "a'b c" {\n    text x_y "x y"\n  }`);
  });
});

describe('export files', () => {
  it('names files with the export extension', () => {
    expect(safeFileName('prod · app', 'png')).toBe('prod · app.png');
    expect(safeFileName('x.mmd', 'mmd')).toBe('x.mmd');
    expect(safeFileName('', 'puml')).toBe('er-diagram.puml');
  });

  it('accepts only real PNG data URLs', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR')]);
    const url = `data:image/png;base64,${png.toString('base64')}`;
    expect(decodePngDataUrl(url)?.equals(png)).toBe(true);
    expect(decodePngDataUrl(`data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`)).toBeNull();
    expect(decodePngDataUrl('data:image/svg+xml;base64,AAAA')).toBeNull();
    expect(decodePngDataUrl('data:image/png;base64,not base64!')).toBeNull();
    expect(decodePngDataUrl(42)).toBeNull();
  });
});
