import { Alert, Button, Group, Loader, Select, Switch, Text } from '@mantine/core';
import { IconAlertCircle, IconFileImport } from '@tabler/icons-react';
import type { CsvDelimiter, ParsedFileInfo, ParseOptions } from '../../../src/shared/importProtocol';

const DELIMITERS: { value: CsvDelimiter; label: string }[] = [
  { value: 'auto', label: 'Detect' },
  { value: ',', label: 'Comma ,' },
  { value: ';', label: 'Semicolon ;' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe |' },
];

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FileSectionProps {
  readonly file: ParsedFileInfo | null;
  readonly error: string | null;
  readonly parsingName: string | null;
  readonly disabled: boolean;
  readonly onPick: () => void;
  readonly onReparse: (options: ParseOptions) => void;
}

/** File chooser, plus the header / delimiter / sheet options of the chosen file. */
export function FileSection({ file, error, parsingName, disabled, onPick, onReparse }: FileSectionProps) {
  const options = file?.options;
  const change = (patch: Partial<ParseOptions>) => options && onReparse({ ...options, ...patch });
  return (
    <>
      <Group gap="sm" align="center">
        <Button size="compact-sm" leftSection={<IconFileImport size={14} />} onClick={onPick} disabled={disabled || parsingName !== null}>
          {file ? 'Choose Another File…' : 'Choose File…'}
        </Button>
        {parsingName !== null ? (
          <Group gap={6}>
            <Loader size="xs" />
            <Text size="sm" c="dimmed">Reading {parsingName}…</Text>
          </Group>
        ) : file ? (
          <Text size="sm">
            <b>{file.fileName}</b>{' '}
            <Text span c="dimmed" size="sm">
              {sizeText(file.sizeBytes)} · {file.totalRows.toLocaleString()} rows · {file.columns.length} columns
            </Text>
          </Text>
        ) : (
          <Text size="sm" c="dimmed">CSV, TSV, JSON (array or one object per line) or Excel .xlsx, up to 200 MB.</Text>
        )}
      </Group>
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={16} />} title="Cannot read the file">
          {error}
        </Alert>
      )}
      {file && options && file.format !== 'json' && (
        <Group gap="md" align="end">
          <Switch label="First row is a header" checked={options.hasHeader} disabled={disabled} onChange={(e) => change({ hasHeader: e.currentTarget.checked })} />
          {(file.format === 'csv' || file.format === 'tsv') && (
            <Select
              label="Delimiter"
              size="xs"
              w={150}
              data={DELIMITERS}
              value={options.delimiter}
              allowDeselect={false}
              disabled={disabled}
              onChange={(value) => value && change({ delimiter: value as CsvDelimiter })}
            />
          )}
          {file.format === 'xlsx' && (
            <Select
              label="Sheet"
              size="xs"
              w={200}
              data={[...file.sheets]}
              value={options.sheet}
              allowDeselect={false}
              disabled={disabled}
              onChange={(value) => value && change({ sheet: value })}
            />
          )}
        </Group>
      )}
    </>
  );
}
