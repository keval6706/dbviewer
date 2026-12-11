import { Badge, Button, Checkbox, Group, Popover, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { IconColumns3, IconSearch } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import {
  columnKeys,
  EMPTY_COLUMN_LAYOUT,
  isEmptyLayout,
  reconcileLayout,
  resolveColumns,
  setColumnVisible,
  showAllColumns,
  type ColumnLayout,
} from '../../grid/columnLayout';
import { shortTypeName } from '../../grid/valueKinds';

export interface ColumnsMenuProps {
  /** Column names of the grid, in data order. */
  readonly columns: readonly string[];
  readonly types?: readonly (string | undefined)[];
  readonly layout: ColumnLayout;
  readonly onChange: (layout: ColumnLayout) => void;
}

/** Toolbar "Columns" button: a searchable checklist to show and hide columns, and reset the view. */
export function ColumnsMenu({ columns, types, layout, onChange }: ColumnsMenuProps) {
  const [search, setSearch] = useState('');
  const keys = useMemo(() => columnKeys(columns), [columns]);
  const view = useMemo(() => resolveColumns(layout, keys), [layout, keys]);
  const hidden = new Set(layout.hidden);
  const needle = search.trim().toLowerCase();
  // Listed in the grid's order, so the list reads like the header.
  const shownOrder = [...view.visible, ...keys.map((_, i) => i).filter((i) => !view.visible.includes(i))];
  const listed = shownOrder.filter((i) => !needle || (columns[i] ?? '').toLowerCase().includes(needle));
  const lastVisible = view.visible.length <= 1;
  const toggle = (key: string, visible: boolean) => onChange(setColumnVisible(reconcileLayout(layout, keys), keys, key, visible));

  return (
    <Popover position="bottom-end" shadow="md" width={280} withinPortal onClose={() => setSearch('')}>
      <Popover.Target>
        <Button
          size="compact-sm"
          variant={view.hiddenCount > 0 ? 'light' : 'default'}
          leftSection={<IconColumns3 size={14} />}
          rightSection={view.hiddenCount > 0 ? <Badge size="xs" variant="filled" tt="none">{view.hiddenCount} hidden</Badge> : undefined}
          title="Show, hide and reset columns"
        >
          Columns
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap={6}>
          <TextInput
            size="xs"
            placeholder="Find a column"
            aria-label="Find a column"
            leftSection={<IconSearch size={12} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            data-autofocus
          />
          <Stack gap={4} className="columns-list">
            {listed.map((i) => {
              const key = keys[i] ?? '';
              const visible = !hidden.has(key);
              const type = types?.[i];
              return (
                <Checkbox
                  key={key}
                  size="xs"
                  checked={visible}
                  disabled={visible && lastVisible}
                  onChange={(e) => toggle(key, e.currentTarget.checked)}
                  label={
                    <Group gap={6} wrap="nowrap">
                      <Text size="xs" truncate="end" maw={170} title={columns[i]}>
                        {columns[i]}
                      </Text>
                      {type && <span className="column-type">{shortTypeName(type)}</span>}
                    </Group>
                  }
                />
              );
            })}
            {listed.length === 0 && (
              <Text size="xs" c="dimmed">
                No column matches.
              </Text>
            )}
          </Stack>
          <Group gap={6} justify="flex-end">
            <Button size="compact-xs" variant="default" disabled={view.hiddenCount === 0} onClick={() => onChange(showAllColumns(layout))}>
              Show all
            </Button>
            <Tooltip label="Show every column in table order, unpinned, at automatic widths">
              <Button size="compact-xs" variant="default" disabled={isEmptyLayout(layout)} onClick={() => onChange(EMPTY_COLUMN_LAYOUT)}>
                Reset
              </Button>
            </Tooltip>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
