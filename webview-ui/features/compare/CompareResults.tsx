import { Alert, Badge, Box, Button, Group, Stack, Tabs, Text, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconFileCode } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { CompareResultView } from '../../../src/shared/compareProtocol';
import { Grid, type GridRow } from '../../Grid';
import { formatCount, formatDuration } from './model';

type Tab = 'added' | 'changed' | 'removed';

export interface CompareResultsProps {
  readonly result: CompareResultView;
  readonly scriptBusy: boolean;
  readonly onGenerateScript: () => void;
}

/** Changed rows show as a source line and a target line, with the differing cells highlighted on both. */
function changedRows(result: CompareResultView): GridRow[] {
  const offset = 1 + result.keyColumns.length;
  return result.changed.flatMap((row, i) => {
    const changed = new Set(row.changed.map((c) => c + offset));
    return [
      { key: `${i}:s`, cells: ['source', ...row.source], changed },
      { key: `${i}:t`, cells: ['target', ...row.target], changed },
    ];
  });
}

function plainRows(rows: CompareResultView['added'], prefix: string): GridRow[] {
  return rows.map((cells, i) => ({ key: `${prefix}${i}`, cells }));
}

function Summary({ result }: { readonly result: CompareResultView }) {
  const { counts } = result;
  return (
    <Group gap={8} wrap="wrap">
      <Badge color="green" variant="light">{formatCount(counts.added)} only in source</Badge>
      <Badge color="yellow" variant="light">{formatCount(counts.changed)} different</Badge>
      <Badge color="red" variant="light">{formatCount(counts.removed)} only in target</Badge>
      <Badge color="gray" variant="light">{formatCount(counts.same)} identical</Badge>
      <Text size="xs" c="dimmed">
        Read {formatCount(counts.sourceRows)} source and {formatCount(counts.targetRows)} target rows in {formatDuration(result.durationMs)}
      </Text>
    </Group>
  );
}

function Notes({ result }: { readonly result: CompareResultView }) {
  const { counts } = result;
  const nullKeys = counts.nullKeysSource + counts.nullKeysTarget;
  const over = Math.max(counts.added, counts.changed, counts.removed) > result.displayLimit;
  return (
    <>
      {result.truncatedNote && (
        <Alert color="yellow" variant="light" radius={0} icon={<IconAlertTriangle size={16} />} p="xs">
          <Text size="xs">{result.truncatedNote}</Text>
        </Alert>
      )}
      {nullKeys > 0 && (
        <Alert color="yellow" variant="light" radius={0} p="xs">
          <Text size="xs">
            Skipped {formatCount(counts.nullKeysSource)} source and {formatCount(counts.nullKeysTarget)} target rows whose key has a NULL; they cannot be matched.
          </Text>
        </Alert>
      )}
      {over && (
        <Text size="xs" c="dimmed" px="sm" py={4}>
          Each tab shows the first {formatCount(result.displayLimit)} rows; the counts and the sync script include all of them.
        </Text>
      )}
    </>
  );
}

export function CompareResults({ result, scriptBusy, onGenerateScript }: CompareResultsProps) {
  const [tab, setTab] = useState<Tab>(() => (result.counts.changed ? 'changed' : result.counts.added ? 'added' : 'removed'));
  const columns = useMemo(() => [...result.keyColumns, ...result.valueColumns], [result]);
  const rows = useMemo(
    () => (tab === 'changed' ? changedRows(result) : plainRows(tab === 'added' ? result.added : result.removed, tab)),
    [result, tab],
  );
  const differences = result.counts.added + result.counts.changed + result.counts.removed;
  const scriptButton = (
    <Button
      size="compact-sm"
      leftSection={<IconFileCode size={14} />}
      disabled={Boolean(result.syncBlockedReason) || differences === 0}
      loading={scriptBusy}
      onClick={onGenerateScript}
    >
      Generate Sync Script
    </Button>
  );
  return (
    <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
      <Group gap="xs" px="sm" py={6} className="toolbar" wrap="nowrap">
        <Summary result={result} />
        <Box style={{ flex: 1 }} />
        {result.syncBlockedReason ? (
          <Tooltip label={result.syncBlockedReason} multiline w={280}>
            <span>{scriptButton}</span>
          </Tooltip>
        ) : (
          scriptButton
        )}
      </Group>
      <Notes result={result} />
      {differences === 0 ? (
        <Text size="sm" p="md" c="dimmed">
          The compared rows and columns are identical.
        </Text>
      ) : (
        <>
          <Tabs value={tab} onChange={(v) => v && setTab(v as Tab)}>
            <Tabs.List px="xs">
              <Tabs.Tab value="added" size="xs">Only in source ({formatCount(result.counts.added)})</Tabs.Tab>
              <Tabs.Tab value="changed" size="xs">Different ({formatCount(result.counts.changed)})</Tabs.Tab>
              <Tabs.Tab value="removed" size="xs">Only in target ({formatCount(result.counts.removed)})</Tabs.Tab>
            </Tabs.List>
          </Tabs>
          {rows.length ? (
            <Grid key={tab} columns={tab === 'changed' ? ['side', ...columns] : columns} rows={rows} />
          ) : (
            <Text size="sm" p="md" c="dimmed">
              No rows.
            </Text>
          )}
        </>
      )}
    </Stack>
  );
}
