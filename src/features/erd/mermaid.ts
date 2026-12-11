/** Mermaid `erDiagram` text of an ER model. Pure, unit-tested. */
import type { ErdColumn, ErdModel, ErdTable } from '../../shared/erdProtocol';
import { columnPairs, exportName, relationCardinality } from './cardinality';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Long SQL type names Mermaid cannot show as one word. */
const TYPE_ALIASES: readonly (readonly [RegExp, string])[] = [
  [/^character varying\b/, 'varchar'],
  [/^character\b/, 'char'],
  [/^timestamp(\(\d+\))? with time zone$/, 'timestamptz'],
  [/^timestamp(\(\d+\))? without time zone$/, 'timestamp'],
  [/^time(\(\d+\))? with time zone$/, 'timetz'],
  [/^time(\(\d+\))? without time zone$/, 'time'],
  [/^double precision$/, 'double'],
  [/^bit varying\b/, 'varbit'],
];

function quoteText(text: string): string {
  return `"${text.replace(/"/g, "'").replace(/[\r\n]+/g, ' ')}"`;
}

/** An entity name: bare when it is a plain identifier, otherwise in double quotes. */
export function mermaidEntity(name: string): string {
  return IDENTIFIER.test(name) ? name : quoteText(name);
}

/** A Mermaid attribute type: one word; arrays become `type_array`, length and precision are dropped. */
export function mermaidType(dataType: string): string {
  const lower = dataType.trim().toLowerCase();
  const array = /\[\]$/.test(lower) || /^array$/.test(lower);
  const base = lower.replace(/(\[\])+$/, '');
  const aliased = TYPE_ALIASES.reduce((text, [pattern, alias]) => (pattern.test(text) ? alias : text), base);
  const word = aliased.replace(/\(.*\)/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
  const typed = /^[0-9]/.test(word) ? `t_${word}` : word;
  return array && !typed.endsWith('_array') ? `${typed}_array` : typed;
}

/** A Mermaid attribute name: word characters only. */
export function mermaidAttribute(name: string): string {
  const word = name.replace(/[^A-Za-z0-9_]+/g, '_') || 'column';
  return /^[A-Za-z_]/.test(word) ? word : `_${word}`;
}

function attributeLine(column: ErdColumn): string {
  const keys = [column.primaryKey ? 'PK' : '', column.foreignKey ? 'FK' : ''].filter(Boolean).join(', ');
  const renamed = mermaidAttribute(column.name) !== column.name;
  const comment = [renamed ? column.name : '', column.nullable || column.primaryKey ? '' : 'not null'].filter(Boolean).join(', ');
  return [mermaidType(column.dataType), mermaidAttribute(column.name), keys, comment ? quoteText(comment) : ''].filter(Boolean).join(' ');
}

function entityBlock(model: ErdModel, table: ErdTable): string[] {
  const name = mermaidEntity(exportName(model, table));
  if (table.columns.length === 0) return [`  ${name} {`, '  }'];
  return [`  ${name} {`, ...table.columns.map((c) => `    ${attributeLine(c)}`), '  }'];
}

export function toMermaid(model: ErdModel): string {
  const byId = new Map(model.tables.map((t) => [t.id, t]));
  const relations = model.relations.flatMap((r) => {
    const source = byId.get(r.sourceTable);
    const target = byId.get(r.targetTable);
    if (!source || !target) return [];
    const { parent, child } = relationCardinality(source, r);
    const label = quoteText(`${r.name} (${columnPairs(r)})`);
    return [`  ${mermaidEntity(exportName(model, target))} ${parent}--${child} ${mermaidEntity(exportName(model, source))} : ${label}`];
  });
  return ['erDiagram', ...model.tables.flatMap((t) => entityBlock(model, t)), ...relations, ''].join('\n');
}
