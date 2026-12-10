import { ActionIcon, Badge, Button, CloseButton, Group, Menu, Popover, Select, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import { IconBookmark, IconFilter, IconPlus, IconSearch, IconSql, IconTrash, IconX } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import type { ColumnFilter, FilterOperator, SavedFilter, TableQuery } from '../src/shared/protocol';
import type { ColumnInfo } from '../src/shared/types';

const OPERATORS: { value: FilterOperator; label: string; needsValue: boolean }[] = [
  { value: 'eq', label: '=', needsValue: true },
  { value: 'neq', label: '≠', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'notContains', label: 'does not contain', needsValue: true },
  { value: 'startsWith', label: 'starts with', needsValue: true },
  { value: 'endsWith', label: 'ends with', needsValue: true },
  { value: 'gt', label: '>', needsValue: true },
  { value: 'gte', label: '≥', needsValue: true },
  { value: 'lt', label: '<', needsValue: true },
  { value: 'lte', label: '≤', needsValue: true },
  { value: 'in', label: 'in (a, b, c)', needsValue: true },
  { value: 'isNull', label: 'is NULL', needsValue: false },
  { value: 'notNull', label: 'is not NULL', needsValue: false },
];
const OP_LABEL = Object.fromEntries(OPERATORS.map((o) => [o.value, o.label]));
const needsValue = (op: FilterOperator) => OPERATORS.find((o) => o.value === op)?.needsValue ?? true;

export interface FilterBarProps {
  readonly columns: readonly ColumnInfo[];
  readonly query: TableQuery;
  readonly saved: readonly SavedFilter[];
  /** Disables buttons while a page loads; the text inputs stay usable so typing is never lost. */
  readonly disabled: boolean;
  readonly onChange: (query: TableQuery) => void;
  readonly onSave: (name: string, query: TableQuery) => void;
  readonly onDeleteSaved: (name: string) => void;
  /** Reports whether a filter popover or the saved-filters menu is open (auto-refresh pauses meanwhile). */
  readonly onOverlayChange?: (open: boolean) => void;
}

function isEmpty(query: TableQuery): boolean {
  return !query.filters.length && !query.search.trim() && !query.where.trim();
}

/** Search box, column filters, a raw WHERE condition and saved filters for one table. */
export function FilterBar({ columns, query, saved, disabled, onChange, onSave, onDeleteSaved, onOverlayChange }: FilterBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const overlayOpen = menuOpen || editorOpen;
  useEffect(() => onOverlayChange?.(overlayOpen), [overlayOpen]);
  const [search, setSearch] = useState(query.search);
  const [seenSearch, setSeenSearch] = useState(query.search);
  const [whereOpen, setWhereOpen] = useState(Boolean(query.where));
  const [where, setWhere] = useState(query.where);
  const [seenWhere, setSeenWhere] = useState(query.where);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);

  // What this bar last sent, so the answer to it does not overwrite text typed since.
  const [sentSearch, setSentSearch] = useState<string | null>(null);
  const [sentWhere, setSentWhere] = useState<string | null>(null);

  // Follow the host's query (e.g. after following a foreign key or applying a saved filter).
  if (query.search !== seenSearch) {
    setSeenSearch(query.search);
    if (query.search !== sentSearch) setSearch(query.search);
    setSentSearch(null);
  }
  if (query.where !== seenWhere) {
    setSeenWhere(query.where);
    if (query.where !== sentWhere) setWhere(query.where);
    setSentWhere(null);
    if (query.where) setWhereOpen(true);
  }

  const applySearch = useDebouncedCallback((text: string) => {
    setSentSearch(text);
    onChange({ ...query, search: text });
  }, 400);
  const applyWhere = () => {
    setSentWhere(where);
    onChange({ ...query, where });
  };
  const columnNames = columns.map((c) => c.name);

  return (
    <Stack gap={4} px="sm" py={6} className="filter-bar">
      <Group gap="xs" wrap="nowrap">
        <TextInput
          size="xs"
          placeholder="Search all columns"
          leftSection={<IconSearch size={14} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            applySearch(e.currentTarget.value);
          }}
          rightSection={search ? <CloseButton size="xs" aria-label="Clear search" onClick={() => { setSearch(''); onChange({ ...query, search: '' }); }} /> : null}
          style={{ flex: 1, maxWidth: 360 }}
        />
        <FilterEditor columns={columns} columnNames={columnNames} query={query} disabled={disabled} onChange={onChange} onOpenChange={setEditorOpen} />
        <Tooltip label="Write your own WHERE condition">
          <Button
            size="compact-sm"
            variant={whereOpen ? 'light' : 'default'}
            leftSection={<IconSql size={14} />}
            onClick={() => setWhereOpen((o) => !o)}
            disabled={disabled}
          >
            WHERE
          </Button>
        </Tooltip>
        <Menu position="bottom-start" withinPortal shadow="md" onOpen={() => setMenuOpen(true)} onClose={() => { setMenuOpen(false); setSaving(false); setSaveName(''); }}>
          <Menu.Target>
            <Button size="compact-sm" variant="default" leftSection={<IconBookmark size={14} />} disabled={disabled}>
              Saved{saved.length ? ` (${saved.length})` : ''}
            </Button>
          </Menu.Target>
          <Menu.Dropdown miw={240}>
            {saved.length === 0 && <Menu.Label>No saved filters for this table</Menu.Label>}
            {saved.map((f) => (
              <Menu.Item
                key={f.name}
                onClick={() => onChange(f.query)}
                rightSection={
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    aria-label={`Delete ${f.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSaved(f.name);
                    }}
                  >
                    <IconTrash size={12} />
                  </ActionIcon>
                }
              >
                {f.name}
              </Menu.Item>
            ))}
            <Menu.Divider />
            {saving ? (
              <Group gap={4} p={4} wrap="nowrap" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <TextInput
                  size="xs"
                  placeholder="Filter name"
                  value={saveName}
                  maxLength={60}
                  autoFocus
                  onChange={(e) => setSaveName(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && saveName.trim()) {
                      onSave(saveName.trim(), query);
                      setSaving(false);
                      setSaveName('');
                    }
                  }}
                />
                <Button size="compact-xs" disabled={!saveName.trim()} onClick={() => { onSave(saveName.trim(), query); setSaving(false); setSaveName(''); }}>
                  Save
                </Button>
              </Group>
            ) : (
              <Menu.Item closeMenuOnClick={false} disabled={isEmpty(query)} leftSection={<IconPlus size={14} />} onClick={() => setSaving(true)}>
                Save current filter…
              </Menu.Item>
            )}
          </Menu.Dropdown>
        </Menu>
        {!isEmpty(query) && (
          <Button size="compact-sm" variant="subtle" leftSection={<IconX size={14} />} disabled={disabled} onClick={() => { setSearch(''); setWhere(''); onChange({ filters: [], search: '', where: '' }); }}>
            Clear
          </Button>
        )}
      </Group>

      {whereOpen && (
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" ff="monospace" c="dimmed">
            WHERE
          </Text>
          <TextInput
            size="xs"
            style={{ flex: 1 }}
            styles={{ input: { fontFamily: 'var(--vscode-editor-font-family)' } }}
            placeholder="e.g. created_at > now() - interval '7 days' AND status <> 'cancelled'"
            value={where}
            onChange={(e) => setWhere(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && applyWhere()}
          />
          <Button size="compact-sm" disabled={disabled || where === query.where} onClick={applyWhere}>
            Apply
          </Button>
        </Group>
      )}

      {query.filters.length > 0 && (
        <Group gap={6}>
          {query.filters.map((f, i) => (
            <Badge
              key={`${f.column}-${i}`}
              variant="light"
              size="lg"
              style={{ textTransform: 'none', fontWeight: 500 }}
              rightSection={
                <CloseButton
                  size="xs"
                  aria-label="Remove filter"
                  disabled={disabled}
                  onClick={() => onChange({ ...query, filters: query.filters.filter((_, j) => j !== i) })}
                />
              }
            >
              {f.column} {OP_LABEL[f.op]}
              {needsValue(f.op) ? ` ${f.value}` : ''}
            </Badge>
          ))}
        </Group>
      )}
    </Stack>
  );
}

interface FilterEditorProps {
  readonly columns: readonly ColumnInfo[];
  readonly columnNames: readonly string[];
  readonly query: TableQuery;
  readonly disabled: boolean;
  readonly onChange: (query: TableQuery) => void;
  readonly onOpenChange: (open: boolean) => void;
}

/** Popover for adding one column filter at a time. */
function FilterEditor({ columns, columnNames, query, disabled, onChange, onOpenChange }: FilterEditorProps) {
  const [opened, setOpened] = useState(false);
  useEffect(() => onOpenChange(opened), [opened]);
  const [column, setColumn] = useState<string | null>(columnNames[0] ?? null);
  const [op, setOp] = useState<FilterOperator>('eq');
  const [value, setValue] = useState('');
  const info = columns.find((c) => c.name === column);
  const enumValues = info?.enumValues?.length && (op === 'eq' || op === 'neq') ? [...info.enumValues] : null;
  const valid = column !== null && (!needsValue(op) || value.trim() !== '');

  const add = () => {
    if (!valid || column === null) return;
    const filter: ColumnFilter = { column, op, value: needsValue(op) ? value : '' };
    onChange({ ...query, filters: [...query.filters, filter] });
    setValue('');
    setOpened(false);
  };

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" width={340} trapFocus withinPortal>
      <Popover.Target>
        <Button
          size="compact-sm"
          variant={query.filters.length ? 'light' : 'default'}
          leftSection={<IconFilter size={14} />}
          onClick={() => setOpened((o) => !o)}
          disabled={disabled}
        >
          Filter{query.filters.length ? ` (${query.filters.length})` : ''}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Stack gap="xs">
            <Select
              size="xs"
              label="Column"
              data={[...columnNames]}
              value={column}
              onChange={setColumn}
              searchable
              allowDeselect={false}
              comboboxProps={{ withinPortal: false }}
            />
            <Select
              size="xs"
              label="Condition"
              data={OPERATORS.map((o) => ({ value: o.value, label: o.label }))}
              value={op}
              onChange={(v) => v && setOp(v as FilterOperator)}
              allowDeselect={false}
              comboboxProps={{ withinPortal: false }}
            />
            {needsValue(op) &&
              (enumValues ? (
                <Select
                  size="xs"
                  label="Value"
                  data={enumValues}
                  value={value || null}
                  onChange={(v) => setValue(v ?? '')}
                  searchable
                  comboboxProps={{ withinPortal: false }}
                />
              ) : (
                <TextInput
                  size="xs"
                  label="Value"
                  description={op === 'in' ? 'Separate values with commas' : info ? info.dataType : undefined}
                  value={value}
                  onChange={(e) => setValue(e.currentTarget.value)}
                  data-autofocus
                />
              ))}
            <Group justify="flex-end" gap="xs">
              <Button size="compact-sm" variant="default" onClick={() => setOpened(false)}>
                Cancel
              </Button>
              <Button size="compact-sm" type="submit" disabled={!valid}>
                Add filter
              </Button>
            </Group>
          </Stack>
        </form>
      </Popover.Dropdown>
    </Popover>
  );
}
