import { Checkbox, Group, NumberInput, SegmentedControl, Stack, Text } from '@mantine/core';
import { MAX_BATCH_SIZE, type ImportOptions } from '../../../src/shared/importProtocol';

export interface OptionsSectionProps {
  readonly options: ImportOptions;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<ImportOptions>) => void;
}

/** Mode, batch size, error handling and NULL handling. */
export function OptionsSection({ options, disabled, onChange }: OptionsSectionProps) {
  return (
    <Stack gap="sm">
      <Group gap="xl" align="end">
        <div>
          <Text size="sm" fw={500} mb={4}>Mode</Text>
          <SegmentedControl
            size="xs"
            disabled={disabled}
            value={options.mode}
            onChange={(mode) => onChange({ mode: mode as ImportOptions['mode'] })}
            data={[
              { value: 'insert', label: 'Add rows' },
              { value: 'replace', label: 'Delete existing rows, then add' },
            ]}
          />
        </div>
        <div>
          <Text size="sm" fw={500} mb={4}>On error</Text>
          <SegmentedControl
            size="xs"
            disabled={disabled}
            value={options.onError}
            onChange={(onError) => onChange({ onError: onError as ImportOptions['onError'] })}
            data={[
              { value: 'stop', label: 'Stop and roll back' },
              { value: 'skip', label: 'Skip the row' },
            ]}
          />
        </div>
        <NumberInput
          label="Rows per batch"
          size="xs"
          w={130}
          min={1}
          max={MAX_BATCH_SIZE}
          allowDecimal={false}
          allowNegative={false}
          clampBehavior="strict"
          disabled={disabled}
          value={options.batchSize}
          onChange={(value) => typeof value === 'number' && onChange({ batchSize: value })}
        />
      </Group>
      <Group gap="xl">
        <Checkbox
          label="Treat empty text as NULL"
          disabled={disabled}
          checked={options.emptyAsNull}
          onChange={(e) => onChange({ emptyAsNull: e.currentTarget.checked })}
        />
        <Checkbox
          label="Commit each batch separately"
          description="For very large files. A failure or Cancel keeps the batches already committed."
          disabled={disabled}
          checked={options.commitPerBatch}
          onChange={(e) => onChange({ commitPerBatch: e.currentTarget.checked })}
        />
      </Group>
    </Stack>
  );
}
