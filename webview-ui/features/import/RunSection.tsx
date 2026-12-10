import { Alert, Button, Group, List, Progress, ScrollArea, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconCircleCheck, IconPlayerStop, IconUpload } from '@tabler/icons-react';
import type { ImportProgress, ImportSummary } from '../../../src/shared/importProtocol';

export interface RunSectionProps {
  readonly running: boolean;
  readonly canStart: boolean;
  readonly blockedReason: string | null;
  readonly totalRows: number;
  readonly progress: ImportProgress | null;
  readonly summary: ImportSummary | null;
  readonly onStart: () => void;
  readonly onCancel: () => void;
}

function SummaryAlert({ summary }: { readonly summary: ImportSummary }) {
  const color = summary.status === 'completed' ? (summary.skipped ? 'yellow' : 'teal') : summary.status === 'cancelled' ? 'gray' : 'red';
  const icon = summary.status === 'completed' ? <IconCircleCheck size={16} /> : <IconAlertCircle size={16} />;
  const title = summary.status === 'completed' ? 'Import finished' : summary.status === 'cancelled' ? 'Import cancelled' : 'Import failed';
  return (
    <Alert color={color} icon={icon} title={title}>
      <Stack gap={6}>
        <Text size="sm">{summary.message}</Text>
        {summary.status === 'completed' && (
          <Text size="sm" c="dimmed">
            {summary.inserted.toLocaleString()} inserted · {summary.skipped.toLocaleString()} skipped
            {summary.deleted !== null ? ` · ${summary.deleted.toLocaleString()} existing rows deleted` : ''}
            {summary.durationMs ? ` · ${(summary.durationMs / 1000).toFixed(1)} s` : ''}
          </Text>
        )}
        {summary.errors.length > 0 && (
          <ScrollArea.Autosize mah={200} type="auto">
            <List size="sm" spacing={2}>
              {summary.errors.map((error, i) => (
                <List.Item key={i}>
                  {error.row > 0 ? <b>Row {error.row}: </b> : null}
                  {error.message}
                </List.Item>
              ))}
            </List>
          </ScrollArea.Autosize>
        )}
        {summary.moreErrors > 0 && <Text size="xs" c="dimmed">…and {summary.moreErrors.toLocaleString()} more errors.</Text>}
        {summary.errors.some((e) => e.row > 0) && <Text size="xs" c="dimmed">Row numbers count data rows in the file, not the header.</Text>}
      </Stack>
    </Alert>
  );
}

/** Start / Cancel, progress while running, and the final summary. */
export function RunSection({ running, canStart, blockedReason, totalRows, progress, summary, onStart, onCancel }: RunSectionProps) {
  const percent = progress && progress.total > 0 ? (progress.processed / progress.total) * 100 : 0;
  return (
    <Stack gap="sm">
      <Group gap="sm">
        <Button size="compact-md" leftSection={<IconUpload size={14} />} disabled={!canStart || running} loading={running} onClick={onStart}>
          Import {totalRows.toLocaleString()} rows
        </Button>
        {running && (
          <Button size="compact-md" variant="default" color="red" leftSection={<IconPlayerStop size={14} />} onClick={onCancel}>
            Cancel
          </Button>
        )}
        {blockedReason && <Text size="sm" c="dimmed">{blockedReason}</Text>}
      </Group>
      {running && (
        <Stack gap={4}>
          <Progress value={percent} animated size="md" />
          <Text size="xs" c="dimmed">
            {progress
              ? `${progress.processed.toLocaleString()} of ${progress.total.toLocaleString()} rows processed · ${progress.inserted.toLocaleString()} inserted · ${progress.skipped.toLocaleString()} skipped`
              : 'Starting…'}
          </Text>
        </Stack>
      )}
      {summary && !running && <SummaryAlert summary={summary} />}
    </Stack>
  );
}
