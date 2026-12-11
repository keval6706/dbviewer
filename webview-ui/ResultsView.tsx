import { Alert, Badge, Box, Button, Group, Loader, SegmentedControl, Stack, Tabs, Text } from '@mantine/core';
import { useInterval } from '@mantine/hooks';
import { IconAlertCircle, IconChartBar, IconCircleCheck, IconInfoCircle, IconPlayerStop, IconTable } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import type { HostMessage } from '../src/shared/protocol';
import { ExportMenu } from './ExportMenu';
import { ChartPanel } from './features/charts/ChartPanel';
import { AutoRefreshControl } from './features/plan/AutoRefreshControl';
import { Grid, type CellRange, type GridRow } from './Grid';
import { SelectionStatus } from './grid/SelectionStatus';
import { isJsonText } from './jsonText';
import { JsonViewerDialog } from './JsonViewerDialog';
import { post, useHostMessages } from './vscode';

type ResultsMessage = Extract<HostMessage, { type: 'queryResults' }>;
type Result = ResultsMessage['results'][number];

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

function summary(result: Result): string {
  const time = formatDuration(result.durationMs);
  if (result.columns.length === 0) {
    return result.affectedRows === null ? `Done in ${time}` : `${result.affectedRows.toLocaleString()} row(s) affected in ${time}`;
  }
  return `${result.rows.length.toLocaleString()} row(s) in ${time}`;
}

/** Seconds since the current run started, updated while it runs. */
function useElapsed(running: boolean): number {
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const interval = useInterval(() => setNow(Date.now()), 250);
  useEffect(() => {
    if (running) {
      const t = Date.now();
      setStarted(t);
      setNow(t);
      interval.start();
    } else {
      interval.stop();
    }
    return interval.stop;
  }, [running]);
  return running ? Math.max(0, now - started) : 0;
}

const rowsCache = new WeakMap<Result, GridRow[]>();

/** Grid rows for a result, built once per result so selection totals don't recompute on every render. */
function resultRows(result: Result | undefined): GridRow[] {
  if (!result) return [];
  const cached = rowsCache.get(result);
  if (cached) return cached;
  const rows = result.rows.map((cells, i) => ({ key: String(i), cells }));
  rowsCache.set(result, rows);
  return rows;
}

export function ResultsView() {
  const [state, setState] = useState<ResultsMessage | null>(null);
  const [active, setActive] = useState('0');
  const [cancelling, setCancelling] = useState(false);
  const [jsonCell, setJsonCell] = useState<{ row: number; col: number } | null>(null);
  const [view, setView] = useState<'grid' | 'chart'>('grid');
  const [autoRefresh, setAutoRefresh] = useState<{ available: boolean; reason: string | null }>({ available: false, reason: null });
  const [runs, setRuns] = useState({ count: 0, failed: false });
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  /** Shape of the last results (statement count and columns), to keep the open tab across refreshes. */
  const lastShape = useRef('');
  const elapsed = useElapsed(Boolean(state?.running));
  const [selectedRange, setSelectedRange] = useState<CellRange | null>(null);

  useHostMessages((message) => {
    if (message.type === 'autoRefreshState') {
      setAutoRefresh({ available: message.available, reason: message.reason });
      return;
    }
    if (message.type !== 'queryResults') return;
    setState(message);
    if (message.running) {
      setRefreshNotice(null);
      return;
    }
    setCancelling(false);
    setRuns((r) => ({ count: r.count + 1, failed: message.error !== null }));
    const shape = message.results.map((r) => r.columns.join('\u0000')).join('\u0001');
    if (shape === lastShape.current && message.error === null) {
      // Same statements again (e.g. auto-refresh): keep the tab, view and open JSON cell.
      return;
    }
    lastShape.current = shape;
    setJsonCell(null);
    // Show the last result that returned rows, which is usually the one people want.
    const withRows = message.results.map((r, i) => (r.columns.length ? i : -1)).filter((i) => i >= 0);
    setActive(String(withRows.length ? withRows[withRows.length - 1] : Math.max(0, message.results.length - 1)));
  });

  if (!state) {
    return (
      <Stack align="center" justify="center" h="100%" gap="xs">
        <IconTable size={32} stroke={1.2} opacity={0.5} />
        <Text c="dimmed" size="sm">
          Run a query to see its results here.
        </Text>
      </Stack>
    );
  }

  const index = Number(active);
  const result = state.results[index];
  const gridRows = resultRows(result);

  return (
    <Stack gap={0} h="100%">
      <Group gap="xs" px="sm" py={6} className="toolbar" wrap="nowrap">
        {state.running ? (
          <Group gap={8} wrap="nowrap">
            <Loader size={14} />
            <Text size="sm">Running… {formatDuration(elapsed)}</Text>
            <Button
              size="compact-sm"
              variant="default"
              color="red"
              leftSection={<IconPlayerStop size={14} />}
              loading={cancelling}
              onClick={() => {
                setCancelling(true);
                post({ type: 'cancelQuery' });
              }}
            >
              Cancel
            </Button>
          </Group>
        ) : result ? (
          <Group gap={6} wrap="nowrap">
            <IconCircleCheck size={16} color="var(--vscode-testing-iconPassed)" />
            <Text size="sm">{summary(result)}</Text>
            {result.truncated && (
              <Badge color="yellow" variant="light" title='Raise "dataStudio.maxQueryRows" to keep more rows'>
                Limited to {result.rows.length.toLocaleString()} rows
              </Badge>
            )}
          </Group>
        ) : null}
        {view === 'grid' && <SelectionStatus range={selectedRange} rows={gridRows} />}
        <Box style={{ flex: 1 }} />
        {result && result.columns.length > 0 && result.rows.length > 0 && (
          <SegmentedControl
            size="xs"
            value={view}
            onChange={(v) => setView(v === 'chart' ? 'chart' : 'grid')}
            data={[
              { value: 'grid', label: <Group gap={4} wrap="nowrap"><IconTable size={14} />Grid</Group> },
              { value: 'chart', label: <Group gap={4} wrap="nowrap"><IconChartBar size={14} />Chart</Group> },
            ]}
          />
        )}
        <AutoRefreshControl
          available={autoRefresh.available}
          reason={autoRefresh.reason}
          running={state.running}
          runCount={runs.count}
          failed={runs.failed}
          onStopped={setRefreshNotice}
        />
        {result && result.columns.length > 0 && (
          <ExportMenu disabled={state.running} onExport={(format) => post({ type: 'export', format, resultIndex: index })} />
        )}
      </Group>
      {refreshNotice && (
        <Alert color="yellow" variant="light" radius={0} py={6} icon={<IconInfoCircle size={16} />} withCloseButton onClose={() => setRefreshNotice(null)}>
          <Text size="sm">{refreshNotice}</Text>
        </Alert>
      )}
      {state.error && (
        <Alert color="red" variant="light" radius={0} icon={<IconAlertCircle size={18} />} title="Query failed">
          <Text size="sm" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {state.error}
          </Text>
        </Alert>
      )}
      {state.results.length > 1 && (
        <Tabs value={active} onChange={(v) => v && setActive(v)} variant="default">
          <Tabs.List px="xs">
            {state.results.map((r, i) => (
              <Tabs.Tab key={i} value={String(i)} size="xs">
                {r.columns.length ? `Result ${i + 1}` : `Statement ${i + 1}`}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
      )}
      {result && result.columns.length > 0 && result.rows.length > 0 && view === 'chart' ? (
        <Box style={{ flex: 1, minHeight: 0 }}>
          {/* Keyed by result and columns, so the chart settings survive a refresh of the same query. */}
          <ChartPanel key={`${index}:${result.columns.join('\u0000')}`} columns={result.columns} rows={result.rows} />
        </Box>
      ) : result && result.columns.length > 0 ? (
        <Grid
          key={index}
          columns={result.columns}
          rows={gridRows}
          onSelectionChange={setSelectedRange}
          onCellView={(row, col) => setJsonCell({ row, col })}
          onCellActivate={(row, col) => isJsonText(result.rows[row]?.[col]) && setJsonCell({ row, col })}
        />
      ) : (
        result && (
          <Text size="sm" c="dimmed" p="md">
            This statement returned no rows.
          </Text>
        )
      )}
      <JsonViewerDialog
        opened={jsonCell !== null && Boolean(result)}
        title={jsonCell && result ? result.columns[jsonCell.col] : ''}
        text={jsonCell && result ? String(result.rows[jsonCell.row]?.[jsonCell.col] ?? '') : ''}
        onClose={() => setJsonCell(null)}
      />
    </Stack>
  );
}
