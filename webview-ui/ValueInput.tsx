import { ActionIcon, JsonInput, MultiSelect, NumberInput, SegmentedControl, Select, Textarea, TextInput, Tooltip } from '@mantine/core';
import { DateInput, DateTimePicker, TimeInput } from '@mantine/dates';
import { IconRefresh } from '@tabler/icons-react';
import type { ColumnInfo } from '../src/shared/types';
import { editorKind, hasTimeZone, splitTimestamp } from './columnKinds';

export interface ValueInputProps {
  readonly column: ColumnInfo;
  /** The value as text; null is SQL NULL and shows as an empty control. */
  readonly value: string | null;
  readonly onChange: (value: string) => void;
  readonly label?: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly error?: React.ReactNode;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
  /** Keep dropdowns inside the surrounding popover so clicks in them do not count as clicks outside it. */
  readonly inline?: boolean;
  readonly placeholder?: string;
}

/** The right Mantine control for a column's type: select for enums, pickers for dates, and so on. */
export function ValueInput(props: ValueInputProps) {
  const { column, value, onChange, inline } = props;
  const text = value ?? '';
  const common = {
    label: props.label,
    description: props.description,
    error: props.error,
    required: props.required,
    disabled: props.disabled,
    autoFocus: props.autoFocus,
    placeholder: props.placeholder ?? (value === null ? 'NULL' : undefined),
    'data-autofocus': props.autoFocus || undefined,
  };
  const portal = inline ? { withinPortal: false } : undefined;

  switch (editorKind(column)) {
    case 'enum':
      return (
        <Select
          {...common}
          data={[...(column.enumValues ?? [])]}
          value={value}
          onChange={(v) => v !== null && onChange(v)}
          searchable
          allowDeselect={false}
          nothingFoundMessage="No such value"
          comboboxProps={portal}
          maxDropdownHeight={240}
        />
      );
    case 'set':
      return (
        <MultiSelect
          {...common}
          data={[...(column.enumValues ?? [])]}
          value={text ? text.split(',') : []}
          onChange={(v) => onChange(v.join(','))}
          searchable
          comboboxProps={portal}
        />
      );
    case 'boolean':
      return (
        <div>
          {props.label && <div className="value-input-label">{props.label}</div>}
          <SegmentedControl
            fullWidth
            disabled={props.disabled}
            data={[
              { value: 'true', label: 'true' },
              { value: 'false', label: 'false' },
            ]}
            value={/^(true|t|1|yes)$/i.test(text) ? 'true' : /^(false|f|0|no)$/i.test(text) ? 'false' : ''}
            onChange={onChange}
          />
          {props.error && <div className="value-input-error">{props.error}</div>}
        </div>
      );
    case 'integer':
    case 'decimal':
      return (
        <NumberInput
          {...common}
          value={text}
          onChange={(v) => onChange(String(v))}
          allowDecimal={editorKind(column) === 'decimal'}
          thousandSeparator={false}
          hideControls={editorKind(column) === 'decimal'}
        />
      );
    case 'date':
      return (
        <DateInput
          {...common}
          value={text || null}
          onChange={(v) => onChange(v ?? '')}
          valueFormat="YYYY-MM-DD"
          popoverProps={portal}
        />
      );
    case 'datetime': {
      const parts = splitTimestamp(text);
      const zone = parts.zone || (hasTimeZone(column.dataType) ? '+00' : '');
      return (
        <DateTimePicker
          {...common}
          description={props.description ?? (zone ? `Time zone offset ${zone} is kept.` : undefined)}
          value={text ? parts.base : null}
          onChange={(v) => onChange(v ? `${String(v).slice(0, 19)}${zone}` : '')}
          valueFormat="YYYY-MM-DD HH:mm:ss"
          withSeconds
          popoverProps={portal}
        />
      );
    }
    case 'time':
      return hasTimeZone(column.dataType) ? (
        <TextInput {...common} value={text} onChange={(e) => onChange(e.currentTarget.value)} />
      ) : (
        <TimeInput {...common} value={text.slice(0, 8)} onChange={(e) => onChange(e.currentTarget.value)} withSeconds />
      );
    case 'json':
      return (
        <JsonInput
          {...common}
          value={text}
          onChange={onChange}
          autosize
          minRows={4}
          maxRows={14}
          formatOnBlur
          validationError="Invalid JSON"
          styles={{ input: { fontFamily: 'var(--vscode-editor-font-family)' } }}
        />
      );
    case 'uuid':
      return (
        <TextInput
          {...common}
          value={text}
          onChange={(e) => onChange(e.currentTarget.value)}
          spellCheck={false}
          rightSection={
            <Tooltip label="Generate a new UUID">
              <ActionIcon variant="subtle" aria-label="Generate UUID" onClick={() => onChange(crypto.randomUUID())} disabled={props.disabled}>
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
          }
        />
      );
    case 'text':
      return <Textarea {...common} value={text} onChange={(e) => onChange(e.currentTarget.value)} autosize minRows={2} maxRows={10} />;
    case 'binary':
      return <TextInput {...common} value={text} disabled description="Binary values cannot be edited here." />;
    default:
      return <TextInput {...common} value={text} onChange={(e) => onChange(e.currentTarget.value)} />;
  }
}
