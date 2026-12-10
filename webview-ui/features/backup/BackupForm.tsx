import { Checkbox, Fieldset, Group, MultiSelect, SegmentedControl, Select, SimpleGrid, Stack, TagsInput, Text } from '@mantine/core';
import type { BackupOptions, MysqlBackupOptions, PgBackupOptions } from '../../../src/shared/backupProtocol';

interface PgProps {
  readonly options: PgBackupOptions;
  readonly schemas: readonly string[];
  readonly onChange: (options: PgBackupOptions) => void;
}

function PgOptions({ options, schemas, onChange }: PgProps) {
  const set = (patch: Partial<PgBackupOptions>) => onChange({ ...options, ...patch });
  const plain = options.format === 'plain';
  return (
    <Stack gap="sm">
      <Select
        label="Format"
        allowDeselect={false}
        value={options.format}
        onChange={(v) => v && set({ format: v as PgBackupOptions['format'] })}
        data={[
          { value: 'custom', label: 'Custom archive (pg_restore, compressed)' },
          { value: 'plain', label: 'Plain SQL (psql)' },
          { value: 'directory', label: 'Directory (one file per table)' },
          { value: 'tar', label: 'Tar archive' },
        ]}
        description="Custom is the most flexible: it is compressed and pg_restore can pick objects from it."
      />
      <div>
        <Text size="sm" fw={500} mb={4}>Content</Text>
        <SegmentedControl
          size="xs"
          value={options.content}
          onChange={(v) => set({ content: v as PgBackupOptions['content'] })}
          data={[
            { value: 'all', label: 'Schema and data' },
            { value: 'schema', label: 'Schema only' },
            { value: 'data', label: 'Data only' },
          ]}
        />
      </div>
      <SimpleGrid cols={2} spacing="sm">
        <TagsInput label="Only schemas" data={[...schemas]} value={[...options.includeSchemas]} onChange={(v) => set({ includeSchemas: v })} placeholder="All" clearable />
        <TagsInput label="Exclude schemas" data={[...schemas]} value={[...options.excludeSchemas]} onChange={(v) => set({ excludeSchemas: v })} clearable />
        <TagsInput
          label="Only tables"
          value={[...options.includeTables]}
          onChange={(v) => set({ includeTables: v })}
          placeholder="All"
          description="Names or patterns such as public.orders or sales.*"
          clearable
        />
        <TagsInput label="Exclude tables" value={[...options.excludeTables]} onChange={(v) => set({ excludeTables: v })} clearable />
      </SimpleGrid>
      <Group gap="lg">
        <Checkbox label="No owner (skip ALTER … OWNER)" checked={options.noOwner} onChange={(e) => set({ noOwner: e.currentTarget.checked })} />
        <Checkbox
          label="Clean (DROP before CREATE)"
          disabled={!plain}
          title={plain ? undefined : 'For archives, choose Clean when restoring instead'}
          checked={plain && options.clean}
          onChange={(e) => set({ clean: e.currentTarget.checked, ifExists: e.currentTarget.checked && options.ifExists })}
        />
        <Checkbox
          label="IF EXISTS"
          disabled={!plain || !options.clean}
          checked={plain && options.clean && options.ifExists}
          onChange={(e) => set({ ifExists: e.currentTarget.checked })}
        />
      </Group>
    </Stack>
  );
}

interface MysqlProps {
  readonly options: MysqlBackupOptions;
  readonly tables: readonly string[];
  readonly onChange: (options: MysqlBackupOptions) => void;
}

function MysqlOptions({ options, tables, onChange }: MysqlProps) {
  const set = (patch: Partial<MysqlBackupOptions>) => onChange({ ...options, ...patch });
  return (
    <Stack gap="sm">
      <Group gap="lg">
        <Checkbox
          label="Single transaction"
          title="A consistent snapshot of InnoDB tables without locking them"
          checked={options.singleTransaction}
          onChange={(e) => set({ singleTransaction: e.currentTarget.checked })}
        />
        <Checkbox label="Routines" checked={options.routines} onChange={(e) => set({ routines: e.currentTarget.checked })} />
        <Checkbox label="Triggers" checked={options.triggers} onChange={(e) => set({ triggers: e.currentTarget.checked })} />
        <Checkbox label="Events" checked={options.events} onChange={(e) => set({ events: e.currentTarget.checked })} />
        <Checkbox label="No data (schema only)" checked={options.noData} onChange={(e) => set({ noData: e.currentTarget.checked })} />
      </Group>
      <MultiSelect
        label="Tables"
        placeholder={options.tables.length ? undefined : 'All tables'}
        data={[...tables]}
        value={[...options.tables]}
        onChange={(v) => set({ tables: v })}
        searchable
        clearable
      />
    </Stack>
  );
}

interface BackupFormProps {
  readonly options: BackupOptions;
  readonly schemas: readonly string[];
  readonly tables: readonly string[];
  readonly onChange: (options: BackupOptions) => void;
}

export function BackupForm({ options, schemas, tables, onChange }: BackupFormProps) {
  if (options.kind === 'sqlite') {
    return (
      <Text size="sm" c="dimmed">
        The database file is copied as it is on disk. Changes Data Studio has saved are included.
      </Text>
    );
  }
  return (
    <Fieldset legend="Options">
      {options.kind === 'postgres' ? (
        <PgOptions options={options} schemas={schemas} onChange={onChange} />
      ) : (
        <MysqlOptions options={options} tables={tables} onChange={onChange} />
      )}
    </Fieldset>
  );
}
