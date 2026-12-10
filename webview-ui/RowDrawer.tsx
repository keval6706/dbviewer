import { Badge, Button, Checkbox, Drawer, Group, ScrollArea, Stack, Text } from '@mantine/core';
import { IconKey } from '@tabler/icons-react';
import { useState } from 'react';
import type { CellValue, ColumnInfo } from '../src/shared/types';
import { editorKind, validateValue } from './columnKinds';
import { formatCell } from './Grid';
import { ValueInput } from './ValueInput';

/** One field: a typed value, SQL NULL, or (new rows only) the column default. */
type FieldState = { readonly mode: 'value' | 'null' | 'default'; readonly text: string };

export interface RowDrawerProps {
  readonly opened: boolean;
  /** Undefined for a new row; the current cell values when editing one. */
  readonly row?: readonly CellValue[];
  readonly columns: readonly ColumnInfo[];
  readonly tableName: string;
  readonly onClose: () => void;
  /**
   * Called with the fields to write: text, null for NULL. Fields left on their default are omitted.
   * When editing, only the fields that changed are included.
   */
  readonly onSave: (values: Readonly<Record<string, string | null>>) => void;
}

/** A required field has no default and cannot be NULL. */
function isRequired(column: ColumnInfo): boolean {
  return !column.nullable && column.defaultValue === null;
}

function initialFields(columns: readonly ColumnInfo[], row: readonly CellValue[] | undefined): Record<string, FieldState> {
  return Object.fromEntries(
    columns.map((c, i): [string, FieldState] => {
      if (row) {
        const value = row[i];
        return [c.name, value === null ? { mode: 'null', text: '' } : { mode: 'value', text: formatCell(value) }];
      }
      return [c.name, isRequired(c) ? { mode: 'value', text: editorKind(c) === 'boolean' ? 'false' : '' } : { mode: 'default', text: '' }];
    }),
  );
}

/** Form for a whole row, with the right input for every column. Opens for "Add row" and "Edit row". */
export function RowDrawer(props: RowDrawerProps) {
  return (
    <Drawer
      opened={props.opened}
      onClose={props.onClose}
      position="right"
      size="md"
      title={
        <Text fw={600}>
          {props.row ? 'Edit row' : 'New row'} · {props.tableName}
        </Text>
      }
      scrollAreaComponent={ScrollArea.Autosize}
    >
      {/* Mounted only while open, so every opening starts from fresh values. */}
      {props.opened && <RowForm {...props} />}
    </Drawer>
  );
}

function RowForm({ row, columns, onClose, onSave }: RowDrawerProps) {
  const isNew = row === undefined;
  const [fields, setFields] = useState(() => initialFields(columns, row));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const original = initialFields(columns, row);

  const update = (name: string, next: FieldState) => {
    setFields((f) => ({ ...f, [name]: next }));
    setErrors(({ [name]: _removed, ...rest }) => rest);
  };

  const save = () => {
    const found: Record<string, string> = {};
    for (const c of columns) {
      const f = fields[c.name];
      if (isRequired(c) && f.mode === 'value' && f.text.trim() === '') {
        found[c.name] = 'Required';
        continue;
      }
      const problem = f.mode === 'value' ? validateValue(c, f.text) : f.mode === 'null' && !c.nullable ? 'This column cannot be NULL' : null;
      if (problem) found[c.name] = problem;
    }
    if (Object.keys(found).length) {
      setErrors(found);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.mantine-Drawer-body [aria-invalid="true"]')?.focus());
      return;
    }
    const values: Record<string, string | null> = {};
    for (const c of columns) {
      const f = fields[c.name];
      const o = original[c.name];
      if (f.mode === 'default') continue;
      if (!isNew && f.mode === o.mode && f.text === o.text) continue;
      values[c.name] = f.mode === 'null' ? null : f.text;
    }
    onSave(values);
  };

  const changedCount = isNew
    ? 0
    : columns.filter((c) => fields[c.name].mode !== original[c.name].mode || fields[c.name].text !== original[c.name].text).length;

  return (
    <Stack gap="md" pb="md">
      {columns.map((c) => {
        const f = fields[c.name];
        const binary = editorKind(c) === 'binary';
        return (
          <Stack key={c.name} gap={4}>
            <Group gap={6} wrap="nowrap">
              {c.isPrimaryKey && <IconKey size={13} />}
              <Text size="sm" fw={600}>
                {c.name}
                {isRequired(c) && (
                  <Text span c="red" inherit>
                    {' '}*
                  </Text>
                )}
              </Text>
              <Badge variant="light" color="gray" size="xs" style={{ textTransform: 'none' }}>
                {c.dataType}
              </Badge>
            </Group>
            <ValueInput
              column={c}
              value={f.mode === 'value' ? f.text : null}
              onChange={(text) => update(c.name, { mode: 'value', text })}
              disabled={f.mode !== 'value' || binary}
              placeholder={f.mode === 'default' ? `DEFAULT${c.defaultValue ? ` (${c.defaultValue})` : ''}` : f.mode === 'null' ? 'NULL' : undefined}
              error={errors[c.name]}
            />
            <Group gap="md">
              {isNew && !isRequired(c) && (
                <Checkbox
                  size="xs"
                  label={c.defaultValue ? `Use default (${c.defaultValue})` : 'Leave unset'}
                  checked={f.mode === 'default'}
                  onChange={(e) => update(c.name, { mode: e.currentTarget.checked ? 'default' : 'value', text: f.text })}
                />
              )}
              {c.nullable && (
                <Checkbox
                  size="xs"
                  label="NULL"
                  checked={f.mode === 'null'}
                  onChange={(e) => update(c.name, { mode: e.currentTarget.checked ? 'null' : 'value', text: f.text })}
                />
              )}
            </Group>
          </Stack>
        );
      })}
      <Group justify="flex-end" gap="sm" pt="sm" className="drawer-actions">
        <Button variant="default" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} disabled={!isNew && changedCount === 0}>
          {isNew ? 'Add row' : changedCount ? `Apply ${changedCount} change${changedCount === 1 ? '' : 's'}` : 'No changes'}
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        Nothing is written to the database until you choose Review &amp; save.
      </Text>
    </Stack>
  );
}
