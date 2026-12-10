import type { DatabaseAdapter } from '../adapters/types';
import type { TableRef } from '../shared/types';
import type { ExplorerNode, ObjectRef, Scope } from './explorer';

/** Columns, indexes, foreign keys, constraints and triggers of one table, as tree folders. */
export async function tableFolders(adapter: DatabaseAdapter, base: string, table: TableRef, scope: Scope): Promise<ExplorerNode[]> {
  const columns = await adapter.listColumns(table);
  const indexes = await adapter.listIndexes(table);
  const foreignKeys = await adapter.listForeignKeys(table);
  const constraints = await adapter.listConstraints(table);
  const triggers = await adapter.listTriggers(table);

  const ref = (kind: ObjectRef['kind'], name: string): ObjectRef => ({ kind, scope, schema: table.schema, name, table: table.name });
  const indexed = new Set(indexes.flatMap((i) => i.columns));
  const referencing = new Map(foreignKeys.flatMap((fk) => fk.columns.map((c) => [c, `${fk.refTable}`] as const)));

  const columnNodes: ExplorerNode[] = columns.map((c) => {
    const notes = [
      c.isPrimaryKey ? 'PK' : '',
      referencing.has(c.name) ? `FK → ${referencing.get(c.name)}` : '',
      c.nullable ? '' : 'not null',
      c.defaultValue !== null ? `default ${c.defaultValue}` : '',
    ].filter(Boolean);
    return {
      type: 'leaf',
      id: `col:${base}/${c.name}`,
      label: c.name,
      description: [c.dataType, ...notes].join(' · '),
      tooltip: `${c.name} ${c.dataType}${notes.length ? `\n${notes.join('\n')}` : ''}${indexed.has(c.name) ? '\nindexed' : ''}`,
      icon: c.isPrimaryKey ? 'key' : referencing.has(c.name) ? 'references' : 'symbol-field',
      object: ref('column', c.name),
    };
  });

  const indexNodes: ExplorerNode[] = indexes.map((i) => ({
    type: 'leaf',
    id: `idx:${base}/${i.name}`,
    label: i.name,
    description: `${i.primary ? 'primary' : i.unique ? 'unique' : ''}${i.method ? ` ${i.method}` : ''} (${i.columns.join(', ')})`.trim(),
    icon: i.primary ? 'key' : 'list-ordered',
    definition: i.definition,
    object: ref('index', i.name),
  }));

  const fkNodes: ExplorerNode[] = foreignKeys.map((fk) => {
    const target = `${fk.refSchema && fk.refSchema !== table.schema ? `${fk.refSchema}.` : ''}${fk.refTable}`;
    return {
      type: 'leaf',
      id: `fk:${base}/${fk.name}`,
      label: fk.name,
      description: `(${fk.columns.join(', ')}) → ${target}(${fk.refColumns.join(', ')})`,
      tooltip: `ON UPDATE ${fk.onUpdate}\nON DELETE ${fk.onDelete}`,
      icon: 'references',
      object: ref('foreignKey', fk.name),
      definition: `FOREIGN KEY (${fk.columns.join(', ')}) REFERENCES ${target} (${fk.refColumns.join(', ')}) ON UPDATE ${fk.onUpdate} ON DELETE ${fk.onDelete}`,
    };
  });

  const constraintNodes: ExplorerNode[] = constraints.map((c) => ({
    type: 'leaf',
    id: `con:${base}/${c.name}`,
    label: c.name,
    description: c.definition,
    icon: c.type === 'check' ? 'pass' : 'symbol-key',
    definition: c.definition,
    object: ref('constraint', c.name),
  }));

  const triggerNodes: ExplorerNode[] = triggers.map((t) => ({
    type: 'leaf',
    id: `trg:${base}/${t.name}`,
    label: t.name,
    description: t.when,
    icon: 'zap',
    definition: t.definition,
    object: ref('trigger', t.name),
  }));

  const folder = (key: string, label: string, icon: string, items: ExplorerNode[], always: boolean): ExplorerNode[] =>
    items.length || always ? [{ type: 'folder', id: `tfolder:${base}/${key}`, label: `${label} (${items.length})`, icon, items }] : [];

  return [
    ...folder('columns', 'Columns', 'symbol-field', columnNodes, true),
    ...folder('indexes', 'Indexes', 'list-ordered', indexNodes, true),
    ...folder('fks', 'Foreign Keys', 'references', fkNodes, true),
    ...folder('constraints', 'Constraints', 'pass', constraintNodes, false),
    ...folder('triggers', 'Triggers', 'zap', triggerNodes, false),
  ];
}
