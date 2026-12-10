import { Badge, Group, Select, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import type { ColumnMapping, ColumnSource, ParsedFileInfo } from '../../../src/shared/importProtocol';
import type { ColumnInfo } from '../../../src/shared/types';
import { columnWarning } from './warnings';

function sourceKey(source: ColumnSource): string {
  return source.kind === 'file' ? `file:${source.index}` : source.kind;
}

function sourceFromKey(key: string, previous: ColumnSource): ColumnSource {
  if (key.startsWith('file:')) return { kind: 'file', index: Number(key.slice(5)) };
  if (key === 'constant') return { kind: 'constant', value: previous.kind === 'constant' ? previous.value : '' };
  return key === 'null' ? { kind: 'null' } : { kind: 'skip' };
}

export interface MappingTableProps {
  readonly columns: readonly ColumnInfo[];
  readonly file: ParsedFileInfo;
  readonly mapping: ColumnMapping;
  readonly emptyAsNull: boolean;
  readonly disabled: boolean;
  readonly onChange: (index: number, source: ColumnSource) => void;
}

function WarningCell({ count, message }: { readonly count: number; readonly message: string | null }) {
  if (!message) {
    return <IconCheck size={14} color="var(--mantine-color-teal-6)" aria-label="No problems in the preview" />;
  }
  return (
    <Tooltip label={message} multiline maw={360} withinPortal>
      <Group gap={4} wrap="nowrap" c="yellow">
        <IconAlertTriangle size={14} />
        <Text size="xs">{count > 1 ? `${count} rows` : 'Check'}</Text>
      </Group>
    </Tooltip>
  );
}

/** One row per table column: which file column (or NULL, a constant, or the default) fills it. */
export function MappingTable({ columns, file, mapping, emptyAsNull, disabled, onChange }: MappingTableProps) {
  const options = [
    { group: 'File columns', items: file.columns.map((name, i) => ({ value: `file:${i}`, label: name })) },
    {
      group: 'Other',
      items: [
        { value: 'skip', label: 'Skip (use column default)' },
        { value: 'null', label: 'NULL' },
        { value: 'constant', label: 'Constant value…' },
      ],
    },
  ];
  return (
    <Table withTableBorder fz="sm" verticalSpacing={4}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Table column</Table.Th>
          <Table.Th>Type</Table.Th>
          <Table.Th w={260}>Value from</Table.Th>
          <Table.Th w={110}>Preview check</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {columns.map((column, i) => {
          const source = mapping[i] ?? { kind: 'skip' };
          const warning = columnWarning(column, source, file.preview, emptyAsNull);
          return (
            <Table.Tr key={column.name}>
              <Table.Td>
                <Group gap={6} wrap="nowrap">
                  <Text size="sm" fw={500}>{column.name}</Text>
                  {column.isPrimaryKey && <Badge size="xs" variant="light">PK</Badge>}
                </Group>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {column.dataType}
                  {column.nullable ? '' : ' · NOT NULL'}
                  {column.defaultValue !== null ? ` · default ${column.defaultValue}` : ''}
                </Text>
              </Table.Td>
              <Table.Td>
                <Group gap={6} wrap="nowrap">
                  <Select
                    size="xs"
                    aria-label={`Value for ${column.name}`}
                    data={options}
                    value={sourceKey(source)}
                    allowDeselect={false}
                    searchable
                    disabled={disabled}
                    onChange={(key) => key && onChange(i, sourceFromKey(key, source))}
                    style={{ flex: 1 }}
                  />
                  {source.kind === 'constant' && (
                    <TextInput
                      size="xs"
                      aria-label={`Constant for ${column.name}`}
                      placeholder="value"
                      value={source.value}
                      disabled={disabled}
                      onChange={(e) => onChange(i, { kind: 'constant', value: e.currentTarget.value })}
                      w={110}
                    />
                  )}
                </Group>
              </Table.Td>
              <Table.Td>
                <WarningCell count={warning.count} message={warning.message} />
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}
