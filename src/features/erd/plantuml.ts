/** PlantUML entity diagram (IE / crow's-foot notation) of an ER model. Pure, unit-tested. */
import type { ErdColumn, ErdModel, ErdTable } from '../../shared/erdProtocol';
import { columnPairs, exportName, relationCardinality } from './cardinality';

/** Text inside double quotes: PlantUML has no escape for `"`, so it becomes `'`. */
function quoted(text: string): string {
  return `"${text.replace(/"/g, "'").replace(/[\r\n]+/g, ' ')}"`;
}

function plain(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

function columnLine(column: ErdColumn): string {
  const stereotypes = [column.primaryKey ? '<<PK>>' : '', column.foreignKey ? '<<FK>>' : ''].filter(Boolean).join(' ');
  const mandatory = column.nullable ? '' : '* ';
  return `  ${mandatory}${plain(column.name)} : ${plain(column.dataType)}${stereotypes ? ` ${stereotypes}` : ''}`;
}

function entityBlock(model: ErdModel, table: ErdTable, alias: string): string[] {
  const keys = table.columns.filter((c) => c.primaryKey);
  const rest = table.columns.filter((c) => !c.primaryKey);
  return [
    `entity ${quoted(exportName(model, table))} as ${alias} {`,
    ...keys.map(columnLine),
    ...(keys.length ? ['  --'] : []),
    ...rest.map(columnLine),
    '}',
  ];
}

export function toPlantUml(model: ErdModel): string {
  // Aliases keep names with spaces, dots or quotes out of the relation lines.
  const alias = new Map(model.tables.map((t, i) => [t.id, `e${i + 1}`]));
  const byId = new Map(model.tables.map((t) => [t.id, t]));
  const relations = model.relations.flatMap((r) => {
    const source = byId.get(r.sourceTable);
    const target = byId.get(r.targetTable);
    if (!source || !target) return [];
    const { parent, child } = relationCardinality(source, r);
    return [`${alias.get(target.id)} ${parent}--${child} ${alias.get(source.id)} : ${plain(`${r.name} (${columnPairs(r)})`)}`];
  });
  return [
    '@startuml',
    'hide circle',
    'skinparam linetype ortho',
    '',
    ...model.tables.flatMap((t) => [...entityBlock(model, t, alias.get(t.id) ?? 'e0'), '']),
    ...relations,
    '@enduml',
    '',
  ].join('\n');
}
