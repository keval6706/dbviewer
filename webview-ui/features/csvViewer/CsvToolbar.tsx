import { ActionIcon, Box, Button, Checkbox, Divider, Group, Loader, NativeSelect, Text, TextInput, Tooltip } from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import { IconChevronLeft, IconChevronRight, IconFileText, IconSearch, IconTerminal2, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { type CsvFileInfo, type CsvOptions, type CsvPage, type CsvQuery, MAX_SEARCH_LENGTH } from '../../../src/shared/csvViewerProtocol';
import type { ColumnLayout } from '../../Grid';
import { ColumnsMenu } from '../columns/ColumnsMenu';
import { send } from './useCsvFile';

const SEARCH_DELAY_MS = 250;

const SEPARATOR_NAMES: Readonly<Record<string, string>> = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Pipe' };

export const separatorName = (delimiter: string): string => SEPARATOR_NAMES[delimiter] ?? delimiter;

interface SearchProps {
  readonly initial: string;
  readonly busy: boolean;
  readonly onSearch: (text: string) => void;
}

function SearchBox({ initial, busy, onSearch }: SearchProps) {
  const [text, setText] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const search = useDebouncedCallback(onSearch, SEARCH_DELAY_MS);

  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      event.stopPropagation();
      input.current?.select();
    };
    window.addEventListener('keydown', focus, true);
    return () => window.removeEventListener('keydown', focus, true);
  }, []);

  const change = (next: string) => {
    setText(next);
    search(next);
  };
  return (
    <TextInput
      ref={input}
      size="xs"
      w={240}
      placeholder="Search all columns"
      aria-label="Search all columns"
      maxLength={MAX_SEARCH_LENGTH}
      leftSection={<IconSearch size={14} />}
      rightSection={
        busy ? (
          <Loader size={12} />
        ) : text ? (
          <ActionIcon size="xs" variant="subtle" aria-label="Clear the search" onClick={() => change('')}>
            <IconX size={12} />
          </ActionIcon>
        ) : null
      }
      value={text}
      onChange={(event) => change(event.currentTarget.value)}
      onKeyDown={(event) => event.key === 'Escape' && text && change('')}
    />
  );
}

function Pager({ page, busy, onMove }: { readonly page: CsvPage; readonly busy: boolean; readonly onMove: (offset: number) => void }) {
  const { offset } = page.query;
  const end = offset + page.rows.length;
  return (
    <Group gap={4} wrap="nowrap">
      <Tooltip label="Previous page">
        <ActionIcon variant="subtle" aria-label="Previous page" disabled={busy || offset === 0} onClick={() => onMove(Math.max(0, offset - page.pageSize))}>
          <IconChevronLeft size={16} />
        </ActionIcon>
      </Tooltip>
      <Text size="sm" c="dimmed" ta="center" style={{ whiteSpace: 'nowrap' }}>
        {(offset + 1).toLocaleString()}–{end.toLocaleString()} of {page.total.toLocaleString()}
      </Text>
      <Tooltip label="Next page">
        <ActionIcon variant="subtle" aria-label="Next page" disabled={busy || end >= page.total} onClick={() => onMove(offset + page.pageSize)}>
          <IconChevronRight size={16} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

interface CsvToolbarProps {
  readonly file: CsvFileInfo;
  readonly page: CsvPage;
  readonly busy: boolean;
  readonly layout: ColumnLayout;
  readonly onLayoutChange: (layout: ColumnLayout) => void;
  readonly onQuery: (change: Partial<CsvQuery>) => void;
  readonly onOptions: (options: CsvOptions) => void;
}

export function CsvToolbar({ file, page, busy, layout, onLayoutChange, onQuery, onOptions }: CsvToolbarProps) {
  const { options } = file;
  return (
    <Group gap="xs" px="sm" py={6} className="toolbar">
      <SearchBox initial={page.query.search} busy={busy} onSearch={(search) => onQuery({ search, offset: 0 })} />
      {page.total > page.pageSize && <Pager page={page} busy={busy} onMove={(offset) => onQuery({ offset })} />}
      <Divider orientation="vertical" />
      <ColumnsMenu columns={file.columns} types={file.columnTypes} layout={layout} onChange={onLayoutChange} />
      <Tooltip label="The character between the columns">
        <NativeSelect
          size="xs"
          aria-label="Separator"
          value={options.delimiter}
          onChange={(event) => onOptions({ ...options, delimiter: event.currentTarget.value as CsvOptions['delimiter'] })}
          data={[
            { value: 'auto', label: options.delimiter === 'auto' ? `Auto (${separatorName(file.delimiter).toLowerCase()})` : 'Auto' },
            ...Object.entries(SEPARATOR_NAMES).map(([value, label]) => ({ value, label })),
          ]}
        />
      </Tooltip>
      <Checkbox size="xs" label="Header row" checked={options.hasHeader} onChange={(event) => onOptions({ ...options, hasHeader: event.currentTarget.checked })} />
      <Box style={{ flex: 1 }} />
      {file.canQuery && (
        <Tooltip label="Open a SQL editor on this file. This adds a DuckDB connection.">
          <Button size="compact-sm" variant="default" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'queryWithDuckDB' })}>
            Query with DuckDB
          </Button>
        </Tooltip>
      )}
      <Button size="compact-sm" variant="default" leftSection={<IconFileText size={14} />} onClick={() => send({ type: 'openAsText' })}>
        Edit as text
      </Button>
    </Group>
  );
}
