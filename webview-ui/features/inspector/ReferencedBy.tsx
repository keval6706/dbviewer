import { Alert, Badge, Button, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconExternalLink, IconHash, IconLink } from '@tabler/icons-react';
import type { ReferencingKey } from '../../../src/shared/protocol';

export type ReferenceCount =
  | { readonly status: 'loading'; readonly requestId: number }
  | { readonly status: 'done'; readonly count: number }
  | { readonly status: 'error'; readonly error: string };

export interface ReferencedByProps {
  /** Null while the keys are being listed. */
  readonly keys: readonly ReferencingKey[] | null;
  readonly error: string | null;
  readonly counts: Readonly<Record<string, ReferenceCount>>;
  /** Why counting/opening is unavailable for this row (e.g. an unsaved new row). */
  readonly unavailable?: string;
  readonly onCount: (key: ReferencingKey) => void;
  readonly onOpen: (key: ReferencingKey) => void;
}

function label(key: ReferencingKey): string {
  return `${key.table} (${key.columns.join(', ')})`;
}

/** Tables whose foreign keys point at this row, with lazy counts and a link to the referencing rows. */
export function ReferencedBy({ keys, error, counts, unavailable, onCount, onOpen }: ReferencedByProps) {
  const header = (
    <Group gap={6}>
      <IconLink size={14} />
      <Text fw={600} size="sm">
        Referenced by
      </Text>
    </Group>
  );
  if (error) {
    return (
      <Stack gap={6}>
        {header}
        <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>
          {error}
        </Alert>
      </Stack>
    );
  }
  if (keys === null) {
    return (
      <Stack gap={6}>
        {header}
        <Loader size="xs" />
      </Stack>
    );
  }
  const pending = keys.filter((k) => counts[k.id] === undefined || counts[k.id].status === 'error');
  return (
    <Stack gap={6}>
      <Group justify="space-between">
        {header}
        {keys.length > 1 && !unavailable && (
          <Button size="compact-xs" variant="subtle" leftSection={<IconHash size={12} />} disabled={pending.length === 0} onClick={() => pending.forEach(onCount)}>
            Count all
          </Button>
        )}
      </Group>
      {keys.length === 0 && (
        <Text size="sm" c="dimmed">
          No foreign keys in other tables point at this table.
        </Text>
      )}
      {unavailable && keys.length > 0 && (
        <Text size="xs" c="dimmed">
          {unavailable}
        </Text>
      )}
      {keys.map((key) => (
        <ReferenceRow key={key.id} refKey={key} count={counts[key.id]} disabled={Boolean(unavailable)} onCount={onCount} onOpen={onOpen} />
      ))}
    </Stack>
  );
}

interface ReferenceRowProps {
  readonly refKey: ReferencingKey;
  readonly count: ReferenceCount | undefined;
  readonly disabled: boolean;
  readonly onCount: (key: ReferencingKey) => void;
  readonly onOpen: (key: ReferencingKey) => void;
}

function ReferenceRow({ refKey, count, disabled, onCount, onOpen }: ReferenceRowProps) {
  const schemaNote = refKey.schema && refKey.schema !== 'main' ? `${refKey.schema}.` : '';
  return (
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <Tooltip label={`${refKey.name}: ${refKey.columns.join(', ')} → ${refKey.refColumns.join(', ')}`} multiline maw={360}>
        <Text size="sm" truncate="end" style={{ flex: 1, minWidth: 0 }}>
          {schemaNote}
          {label(refKey)}
        </Text>
      </Tooltip>
      <Group gap={4} wrap="nowrap">
        {count?.status === 'loading' && <Loader size={14} />}
        {count?.status === 'done' && (
          <Badge variant="light" color={count.count > 0 ? 'blue' : 'gray'} style={{ textTransform: 'none' }}>
            {count.count.toLocaleString()} row{count.count === 1 ? '' : 's'}
          </Badge>
        )}
        {count?.status === 'error' && (
          <Tooltip label={count.error} multiline maw={320}>
            <Badge variant="light" color="red" style={{ textTransform: 'none' }}>
              Count failed
            </Badge>
          </Tooltip>
        )}
        {(count === undefined || count.status === 'error') && (
          <Button size="compact-xs" variant="default" disabled={disabled} onClick={() => onCount(refKey)}>
            {count?.status === 'error' ? 'Retry' : 'Count'}
          </Button>
        )}
        <Tooltip label={`Open ${refKey.table} filtered to the rows referencing this one`}>
          <Button size="compact-xs" variant="default" disabled={disabled} leftSection={<IconExternalLink size={12} />} onClick={() => onOpen(refKey)}>
            Open
          </Button>
        </Tooltip>
      </Group>
    </Group>
  );
}
