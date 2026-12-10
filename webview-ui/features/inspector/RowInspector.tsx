import { ActionIcon, Badge, Box, Button, CloseButton, CopyButton, Drawer, Group, Menu, ScrollArea, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { JsonViewer } from '@mantine/code-highlight';
import { useHotkeys } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconBraces, IconCheck, IconChevronDown, IconChevronUp, IconCopy, IconDatabase, IconSearch } from '@tabler/icons-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { CellValue, ColumnInfo, Dialect, TableRef } from '../../../src/shared/types';
import { isJsonText, parseJson } from '../../jsonText';
import { buildInsert, fieldType, matchingFields, rowToJson } from './format';

export interface RowInspectorProps {
  readonly columns: readonly string[];
  readonly columnInfo?: readonly ColumnInfo[];
  readonly row: readonly CellValue[];
  readonly onClose: () => void;
  /** Extra buttons in the inspector's toolbar. */
  readonly actions?: ReactNode;
  /** Defaults to true; pass false to keep the component mounted but hidden. */
  readonly opened?: boolean;
  readonly title?: string;
  /** "Row 3 of 200", and previous/next buttons when the handlers are given. */
  readonly position?: { readonly index: number; readonly total: number };
  readonly onPrevious?: () => void;
  readonly onNext?: () => void;
  /** Enables "Copy as INSERT" with the table's name and quoting rules. */
  readonly insertTarget?: { readonly dialect: Dialect; readonly table: TableRef };
  /** Extra sections under the fields, e.g. "Referenced by". */
  readonly children?: ReactNode;
}

async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notifications.show({ color: 'teal', message: `Copied ${what}.`, autoClose: 2500 });
  } catch {
    notifications.show({ color: 'red', message: `Could not copy ${what} to the clipboard.` });
  }
}

/** One row shown vertically (field | value | type), with search, copy and row navigation. */
export function RowInspector(props: RowInspectorProps) {
  const [search, setSearch] = useState('');
  const { columns, row, position } = props;
  const visible = useMemo(() => matchingFields(columns, row, search), [columns, row, search]);
  const info = (name: string) => props.columnInfo?.find((c) => c.name === name);

  useHotkeys([
    ['alt+ArrowUp', () => props.onPrevious?.()],
    ['alt+ArrowDown', () => props.onNext?.()],
  ]);

  const copyInsert = () => {
    if (!props.insertTarget) return;
    try {
      void copyText(buildInsert(props.insertTarget.dialect, props.insertTarget.table, columns, row), 'the INSERT statement');
    } catch (error) {
      notifications.show({ color: 'red', message: error instanceof Error ? error.message : 'Could not build the INSERT statement.' });
    }
  };

  return (
    <Drawer
      opened={props.opened ?? true}
      onClose={props.onClose}
      position="right"
      size="lg"
      title={
        <Group gap="xs">
          <Text fw={600}>{props.title ?? 'Row'}</Text>
          {position && (
            <Badge variant="light" color="gray" style={{ textTransform: 'none' }}>
              Row {(position.index + 1).toLocaleString()} of {position.total.toLocaleString()}
            </Badge>
          )}
        </Group>
      }
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <Stack gap="sm">
        <Group gap="xs" wrap="nowrap">
          <Tooltip label="Previous row (Alt+↑)">
            <ActionIcon variant="default" aria-label="Previous row" disabled={!props.onPrevious} onClick={props.onPrevious}>
              <IconChevronUp size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Next row (Alt+↓)">
            <ActionIcon variant="default" aria-label="Next row" disabled={!props.onNext} onClick={props.onNext}>
              <IconChevronDown size={16} />
            </ActionIcon>
          </Tooltip>
          <TextInput
            size="xs"
            placeholder="Search fields and values"
            leftSection={<IconSearch size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            rightSection={search ? <CloseButton size="xs" aria-label="Clear search" onClick={() => setSearch('')} /> : null}
            style={{ flex: 1 }}
            data-autofocus
          />
          <Menu position="bottom-end" withinPortal shadow="md">
            <Menu.Target>
              <Button size="compact-sm" variant="default" leftSection={<IconCopy size={14} />}>
                Copy
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconBraces size={14} />} onClick={() => void copyText(rowToJson(columns, row, props.columnInfo), 'the row as JSON')}>
                Copy row as JSON
              </Menu.Item>
              <Menu.Item leftSection={<IconDatabase size={14} />} disabled={!props.insertTarget} onClick={copyInsert}>
                Copy row as INSERT
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          {props.actions}
        </Group>
        <FieldTable columns={columns} row={row} visible={visible} info={info} />
        {visible.length === 0 && (
          <Text size="sm" c="dimmed" ta="center">
            No field or value matches “{search}”.
          </Text>
        )}
        {props.children}
      </Stack>
    </Drawer>
  );
}

interface FieldTableProps {
  readonly columns: readonly string[];
  readonly row: readonly CellValue[];
  readonly visible: readonly number[];
  readonly info: (name: string) => ColumnInfo | undefined;
}

function FieldTable({ columns, row, visible, info }: FieldTableProps) {
  return (
    <Table withRowBorders verticalSpacing={4} horizontalSpacing="xs" layout="fixed" fz="sm">
      <Table.Thead>
        <Table.Tr>
          <Table.Th w="30%">Field</Table.Th>
          <Table.Th>Value</Table.Th>
          <Table.Th w="20%">Type</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {visible.map((i) => {
          const name = columns[i];
          const column = info(name);
          const value = row[i] ?? null;
          return (
            <Table.Tr key={`${name}-${i}`}>
              <Table.Td style={{ verticalAlign: 'top', wordBreak: 'break-word' }}>
                <Text size="sm" fw={column?.isPrimaryKey ? 700 : 500} title={column?.isPrimaryKey ? 'Primary key' : undefined}>
                  {name}
                </Text>
              </Table.Td>
              <Table.Td style={{ verticalAlign: 'top' }}>
                <FieldValue value={value} />
              </Table.Td>
              <Table.Td style={{ verticalAlign: 'top', wordBreak: 'break-word' }}>
                <Text size="xs" c="dimmed">
                  {fieldType(value, column)}
                </Text>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

function FieldValue({ value }: { readonly value: CellValue }) {
  if (value === null) {
    return (
      <Text size="sm" c="dimmed" fs="italic">
        NULL
      </Text>
    );
  }
  const text = String(value);
  const parsed = isJsonText(value) ? parseJson(value) : undefined;
  return (
    <Group gap={4} wrap="nowrap" align="flex-start">
      <Box style={{ flex: 1, minWidth: 0 }}>
        {parsed ? (
          <JsonViewer
            value={parsed.value}
            defaultExpandDepth={1}
            withCopyButton={false}
            withTypes
            withChevrons
            collapseStringsAfterLength={200}
            groupArraysAfterLength={100}
            fontSize="var(--vscode-editor-font-size)"
            className="json-viewer"
          />
        ) : (
          <Text
            size="sm"
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'var(--vscode-editor-font-family)', maxHeight: 240, overflow: 'auto' }}
          >
            {text}
          </Text>
        )}
      </Box>
      <CopyButton value={text} timeout={1500}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Copied' : 'Copy value'}>
            <ActionIcon size="sm" variant="subtle" color={copied ? 'teal' : 'gray'} aria-label="Copy value" onClick={copy}>
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}
