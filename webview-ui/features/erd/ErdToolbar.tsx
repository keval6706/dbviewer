import { ActionIcon, Badge, Button, Menu, MultiSelect, Select, Text, TextInput, Tooltip } from '@mantine/core';
import { IconChevronDown, IconCopy, IconDownload, IconFocus2, IconLayoutGrid, IconMaximize, IconRefresh, IconSearch } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { ErdModel } from '../../../src/shared/erdProtocol';
import type { ErdExportKind } from './exportActions';
import { tableLabel, type ViewFilter } from './graph';

export interface ErdToolbarProps {
  readonly model: ErdModel;
  readonly filter: ViewFilter;
  readonly search: string;
  readonly matchCount: number;
  readonly visibleCount: number;
  readonly onFilter: (filter: ViewFilter) => void;
  readonly onSearch: (search: string) => void;
  readonly onShowMatches: () => void;
  readonly onArrange: () => void;
  readonly onFit: () => void;
  readonly onExport: (kind: ErdExportKind) => void;
  readonly onReload: () => void;
}

export function ErdToolbar(props: ErdToolbarProps) {
  const { model, filter, search, matchCount } = props;
  const tableOptions = useMemo(
    () =>
      model.tables
        .map((t) => ({ value: t.id, label: tableLabel(model, t) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [model],
  );
  return (
    <div className="erd-toolbar">
      <TextInput
        size="xs"
        w={200}
        placeholder="Find table"
        aria-label="Find table"
        leftSection={<IconSearch size={14} />}
        value={search}
        onChange={(event) => props.onSearch(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') props.onShowMatches();
        }}
        rightSection={search ? <Badge size="xs" variant="light">{matchCount}</Badge> : null}
        rightSectionWidth={search ? 36 : undefined}
      />
      <Select
        size="xs"
        w={230}
        placeholder="Focus on a table and its neighbours"
        aria-label="Focus on a table"
        leftSection={<IconFocus2 size={14} />}
        data={tableOptions}
        value={filter.focus}
        onChange={(value) => props.onFilter({ ...filter, focus: value })}
        searchable
        clearable
        limit={200}
        nothingFoundMessage="No such table"
      />
      {model.schemas.length > 1 ? (
        <MultiSelect
          size="xs"
          miw={180}
          maw={360}
          placeholder={filter.schemas.length ? undefined : 'All schemas'}
          aria-label="Schemas"
          data={[...model.schemas]}
          value={[...filter.schemas]}
          onChange={(schemas) => props.onFilter({ ...filter, schemas })}
          clearable
          searchable
        />
      ) : null}
      <Tooltip label="Lay out the visible tables again">
        <Button size="xs" variant="default" leftSection={<IconLayoutGrid size={14} />} onClick={props.onArrange}>
          Arrange
        </Button>
      </Tooltip>
      <Tooltip label="Fit the diagram in the window">
        <ActionIcon variant="default" aria-label="Fit to window" onClick={props.onFit}>
          <IconMaximize size={14} />
        </ActionIcon>
      </Tooltip>
      <Menu position="bottom-start" shadow="md" withinPortal>
        <Menu.Target>
          <Button size="xs" variant="default" leftSection={<IconDownload size={14} />} rightSection={<IconChevronDown size={12} />}>
            Export
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Visible tables</Menu.Label>
          <Menu.Item onClick={() => props.onExport('svg')}>SVG image…</Menu.Item>
          <Menu.Item onClick={() => props.onExport('png')}>PNG image (2×)…</Menu.Item>
          <Menu.Item onClick={() => props.onExport('mermaid')}>Mermaid erDiagram…</Menu.Item>
          <Menu.Item onClick={() => props.onExport('plantuml')}>PlantUML…</Menu.Item>
          <Menu.Divider />
          <Menu.Item leftSection={<IconCopy size={14} />} onClick={() => props.onExport('copyMermaid')}>
            Copy as Mermaid
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <Tooltip label="Read the schema again">
        <ActionIcon variant="default" aria-label="Reload" onClick={props.onReload}>
          <IconRefresh size={14} />
        </ActionIcon>
      </Tooltip>
      <Text size="xs" c="dimmed" ml="auto">
        {props.visibleCount} of {model.tables.length} tables · {model.relations.length} foreign keys · double-click a table to open it
      </Text>
    </div>
  );
}
