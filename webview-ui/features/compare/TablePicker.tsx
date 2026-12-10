import { Badge, Group, Select, Stack, Text } from '@mantine/core';
import type { CompareConnection, OptionLevel } from '../../../src/shared/compareProtocol';
import { connectionLabel, type SideState } from './model';

export interface TablePickerProps {
  readonly title: string;
  readonly side: SideState;
  readonly connections: readonly CompareConnection[];
  readonly disabled: boolean;
  readonly onConnection: (id: string | null) => void;
  readonly onLevel: (level: OptionLevel, value: string | null) => void;
}

const ENV_COLORS: Record<CompareConnection['environment'], string | null> = {
  none: null,
  development: 'green',
  staging: 'yellow',
  production: 'red',
};

/** Connection, database (PostgreSQL), schema and table for one side of the compare. */
export function TablePicker({ title, side, connections, disabled, onConnection, onLevel }: TablePickerProps) {
  const connection = connections.find((c) => c.id === side.connectionId);
  const envColor = connection ? ENV_COLORS[connection.environment] : null;
  return (
    <Stack gap={6}>
      <Group gap={6}>
        <Text fw={600} size="sm">
          {title}
        </Text>
        {connection && envColor && (
          <Badge size="xs" color={envColor} variant="light">
            {connection.environment}
          </Badge>
        )}
        {connection?.readOnly && (
          <Badge size="xs" variant="outline">
            read-only
          </Badge>
        )}
      </Group>
      <Select
        size="xs"
        label="Connection"
        placeholder="Choose a connection"
        data={connections.map((c) => ({ value: c.id, label: connectionLabel(c) }))}
        value={side.connectionId}
        onChange={onConnection}
        searchable
        disabled={disabled}
      />
      {connection?.dialect === 'postgres' && (
        <Select
          size="xs"
          label="Database"
          placeholder="Connection default"
          data={[...side.databases]}
          value={side.database}
          onChange={(v) => onLevel('databases', v)}
          searchable
          clearable
          disabled={disabled}
        />
      )}
      <Select
        size="xs"
        label={connection?.dialect === 'mysql' ? 'Database' : 'Schema'}
        placeholder="Choose"
        data={[...side.schemas]}
        value={side.schema}
        onChange={(v) => onLevel('schemas', v)}
        searchable
        disabled={disabled || !connection}
      />
      <Select
        size="xs"
        label="Table"
        placeholder={side.loading ? 'Loading…' : 'Choose a table'}
        data={[...side.tables]}
        value={side.table}
        onChange={(v) => onLevel('tables', v)}
        searchable
        disabled={disabled || !side.schema}
        nothingFoundMessage="No tables"
        error={side.error}
      />
    </Stack>
  );
}
