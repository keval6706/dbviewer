import { Checkbox, Fieldset, Group, Select, Stack, Text } from '@mantine/core';
import type { RestoreOptions } from '../../../src/shared/backupProtocol';
import type { Dialect } from '../../../src/shared/types';

interface RestoreFormProps {
  readonly dialect: Dialect;
  readonly options: RestoreOptions;
  readonly onChange: (options: RestoreOptions) => void;
}

export function RestoreForm({ dialect, options, onChange }: RestoreFormProps) {
  const set = (patch: Partial<RestoreOptions>) => onChange({ ...options, ...patch });
  if (dialect === 'sqlite') {
    return (
      <Text size="sm" c="dimmed">
        The database file is replaced by the chosen file. Data Studio disconnects first and keeps the current file next to it.
      </Text>
    );
  }
  if (dialect === 'mysql') {
    return (
      <Text size="sm" c="dimmed">
        The file is run by the mysql client against the selected database. It stops at the first error.
      </Text>
    );
  }
  const archive = options.pgFormat !== 'plain';
  return (
    <Fieldset legend="Options">
      <Stack gap="sm">
        <Select
          label="File type"
          allowDeselect={false}
          value={options.pgFormat}
          onChange={(v) => v && set({ pgFormat: v as RestoreOptions['pgFormat'] })}
          data={[
            { value: 'auto', label: 'Detect from the file' },
            { value: 'archive', label: 'Archive: custom, tar or directory (pg_restore)' },
            { value: 'plain', label: 'Plain SQL (psql)' },
          ]}
        />
        <Group gap="lg">
          <Checkbox
            label="Single transaction"
            title="All or nothing: an error rolls back everything restored so far"
            checked={options.singleTransaction}
            onChange={(e) => set({ singleTransaction: e.currentTarget.checked })}
          />
          <Checkbox
            label="Clean (drop objects first)"
            disabled={!archive}
            title={archive ? undefined : 'Plain dumps contain their own DROP statements if they were made with Clean'}
            checked={options.clean}
            onChange={(e) => set({ clean: e.currentTarget.checked, ifExists: e.currentTarget.checked && options.ifExists })}
          />
          <Checkbox label="IF EXISTS" disabled={!archive || !options.clean} checked={options.ifExists} onChange={(e) => set({ ifExists: e.currentTarget.checked })} />
          <Checkbox label="No owner" disabled={!archive} checked={options.noOwner} onChange={(e) => set({ noOwner: e.currentTarget.checked })} />
        </Group>
      </Stack>
    </Fieldset>
  );
}
