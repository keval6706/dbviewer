import { Badge, Button, Group, Popover, Stack, Text } from '@mantine/core';
import { useState, type KeyboardEvent } from 'react';
import type { CellValue, ColumnInfo } from '../src/shared/types';
import { editorKind, validateValue } from './columnKinds';
import { formatCell } from './Grid';
import { ValueInput } from './ValueInput';

export interface CellEditorProps {
  readonly column: ColumnInfo;
  readonly value: CellValue | undefined;
  /** Called with the new value as text, null for SQL NULL, or undefined for the column default (new rows only). */
  readonly onCommit: (text: string | null | undefined) => void;
  readonly onCancel: () => void;
  readonly allowDefault: boolean;
}

function initialText(value: CellValue | undefined): string | null {
  if (value === undefined || value === null) return value === null ? null : '';
  return formatCell(value);
}

/**
 * Edits one cell in a popover with the control that fits the column: a select for enums,
 * date and time pickers, number inputs, a JSON editor, and so on. Enter (or Cmd/Ctrl+Enter in
 * multi-line editors) applies, Escape cancels, and clicking elsewhere applies a valid change.
 */
export function CellEditor({ column, value, onCommit, onCancel, allowDefault }: CellEditorProps) {
  const original = initialText(value);
  const [text, setText] = useState<string | null>(original);
  const [error, setError] = useState<string | null>(null);
  const kind = editorKind(column);
  const multiLine = kind === 'text' || kind === 'json';

  const apply = (quietly = false) => {
    if (text === original) {
      onCancel();
      return;
    }
    const problem = validateValue(column, text);
    if (problem) {
      if (quietly) onCancel();
      else setError(problem);
      return;
    }
    onCommit(text);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && (event.target as HTMLElement).getAttribute('aria-expanded') !== 'true') {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === 'Enter' && (!multiLine || event.metaKey || event.ctrlKey)) {
      // Selects and pickers use Enter themselves while their dropdown is open.
      if ((event.target as HTMLElement).getAttribute('aria-expanded') === 'true') return;
      event.preventDefault();
      apply();
    }
  };

  return (
    <Popover
      opened
      onDismiss={() => apply(true)}
      closeOnEscape={false}
      trapFocus
      position="bottom-start"
      width={kind === 'json' || kind === 'text' ? 420 : 320}
      shadow="md"
      withinPortal
    >
      <Popover.Target>
        <span className="cell-editing-anchor">{original === null ? 'NULL' : original}</span>
      </Popover.Target>
      <Popover.Dropdown onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <Stack gap="xs">
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Text size="sm" fw={600} truncate="end">
              {column.name}
            </Text>
            <Badge variant="light" color="gray" size="sm" style={{ textTransform: 'none' }}>
              {column.dataType}
            </Badge>
          </Group>
          <ValueInput
            column={column}
            value={text}
            onChange={(v) => {
              setText(v);
              setError(null);
            }}
            error={error}
            autoFocus
            inline
          />
          <Group justify="space-between" gap="xs">
            <Group gap={4}>
              {column.nullable && (
                <Button size="compact-xs" variant="default" onClick={() => onCommit(null)}>
                  Set NULL
                </Button>
              )}
              {allowDefault && (
                <Button size="compact-xs" variant="default" onClick={() => onCommit(undefined)}>
                  Use default
                </Button>
              )}
            </Group>
            <Group gap={4}>
              <Button size="compact-xs" variant="subtle" onClick={onCancel}>
                Cancel
              </Button>
              <Button size="compact-xs" onClick={() => apply()}>
                Apply
              </Button>
            </Group>
          </Group>
          <Text size="xs" c="dimmed">
            {multiLine ? 'Cmd/Ctrl+Enter applies' : 'Enter applies'} · Esc cancels · nothing is saved until you review
          </Text>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
