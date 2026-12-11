import { Alert, Badge, Box, Button, Group, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { useInterval } from '@mantine/hooks';
import { IconChartBar, IconCircleCheck, IconInfoCircle, IconPlayerStop, IconTable } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { ExportMenu } from './ExportMenu';
import { QueryErrorAlert } from './features/results/ErrorDetail';
import { MessagesPanel } from './features/results/MessagesPanel';
import { ResultTabBar } from './features/results/ResultTabBar';
import { MESSAGES_TAB, messageCount, receiveResults, receiveTabs, type ResultsState } from './features/results/resultsState';
import { ChartPanel } from './features/charts/ChartPanel';
import { AutoRefreshControl } from './features/plan/AutoRefreshControl';
import { Grid, type CellRange, type GridRow } from './Grid';
import { SelectionStatus } from './grid/SelectionStatus';
import { isJsonText } from './jsonText';
import { JsonViewerDialog } from './JsonViewerDialog';
import { post, useHostMessages } from './vscode';

type Result = ResultsState['tabs'][number]['result'];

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
  const [tabsState, setState] = useState<ResultsState | null>(null);
  /** The latest state, for the host-message handler, which is registered once. */
  const current = useRef<ResultsState | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [jsonCell, setJsonCell] = useState<{ row: number; col: number } | null>(null);
  const [view, setView] = useState<'grid' | 'chart'>('grid');
  const [autoRefresh, setAutoRefresh] = useState<{ available: boolean; reason: string | null }>({ available: false, reason: null });
  const [runs, setRuns] = useState({ count: 0, failed: false });
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const elapsed = useElapsed(Boolean(tabsState?.message.running));
  const [selectedRange, setSelectedRange] = useState<CellRange | null>(null);

  useHostMessages((message) => {
    if (message.type === 'autoRefreshState') {
      setAutoRefresh({ available: message.available, reason: message.reason });
      return;
    }
    if (message.type === 'resultTabs') {
      if (current.current) {
        current.current = receiveTabs(current.current, message.tabs);
        setState(current.current);
      }
      return;
    }
    if (message.type !== 'queryResults') return;
    const next = receiveResults(current.current, message);
    // A different tab is open now: its JSON cell does not apply.
    if (next.active !== current.current?.active) setJsonCell(null);
    current.current = next;
    setState(next);
    if (message.running) {
      setRefreshNotice(null);
      return;
    }
    setCancelling(false);
    setRuns((r) => ({ count: r.count + 1, failed: message.error !== null }));
  });

  if (!tabsState) {
    return (
      <Stack align="center" justify="center" h="100%" gap="xs">
        <IconTable size={32} stroke={1.2} opacity={0.5} />
        <Text c="dimmed" size="sm">
          Run a query to see its results here.
        </Text>
      </Stack>
    );
  }

  const state = tabsState.message;
  const tab = tabsState.tabs.find((t) => t.id === tabsState.active);
  const result = tab?.result;
  const gridRows = resultRows(result);
  const showMessages = tabsState.active === MESSAGES_TAB;
  const activate = (id: string) => {
    current.current = { ...tabsState, active: id };
    setState(current.current);
    setJsonCell(null);
  };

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
        ) : result && !showMessages ? (
          <Group gap={6} wrap="nowrap">
            <IconCircleCheck size={16} color="var(--vscode-testing-iconPassed)" />
            <Text size="sm">{summary(result)}</Text>
            {result.truncated && (
              <Badge color="yellow" variant="light" title='Raise "dataStudio.maxQueryRows" to keep more rows, or use "Run Query to File…" for all of them'>
                Limited to {result.rows.length.toLocaleString()} rows
              </Badge>
            )}
          </Group>
        ) : null}
        {view === 'grid' && !showMessages && <SelectionStatus range={selectedRange} rows={gridRows} />}
        <Box style={{ flex: 1 }} />
        {!showMessages && result && result.columns.length > 0 && result.rows.length > 0 && (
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
        {!showMessages && tab && result && result.columns.length > 0 && (
          <ExportMenu disabled={state.running} onExport={(format) => post({ type: 'export', format, resultIndex: tab.statement, tabId: tab.id })} />
        )}
      </Group>
      {refreshNotice && (
        <Alert color="yellow" variant="light" radius={0} py={6} icon={<IconInfoCircle size={16} />} withCloseButton onClose={() => setRefreshNotice(null)}>
          <Text size="sm">{refreshNotice}</Text>
        </Alert>
      )}
      {state.error && <QueryErrorAlert error={state.error} detail={state.errorDetail} />}
      <ResultTabBar
        tabs={tabsState.tabs}
        active={tabsState.active}
        messageCount={messageCount(state)}
        hasError={(state.messages ?? []).some((m) => m.error)}
        onActivate={activate}
        onPin={(id, pinned) => post({ type: 'pinResultTab', id, pinned })}
        onRename={(id, title) => post({ type: 'renameResultTab', id, title })}
        onClose={(mode, id) => post({ type: 'closeResultTabs', mode, id })}
      />
      {showMessages ? (
        <MessagesPanel groups={state.messages ?? []} />
      ) : tab && result && result.columns.length > 0 && result.rows.length > 0 && view === 'chart' ? (
        <Box style={{ flex: 1, minHeight: 0 }}>
          {/* Keyed by statement and columns, so the chart settings survive a refresh of the same query. */}
          <ChartPanel key={`${tab.statement}:${result.columns.join('\u0000')}`} columns={result.columns} rows={result.rows} />
        </Box>
      ) : tab && result && result.columns.length > 0 ? (
        <Grid
          // Unpinned tabs are keyed by statement, so a refresh of the same query keeps the grid.
          key={tab.pinned ? tab.id : `s${tab.statement}`}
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
        opened={jsonCell !== null && Boolean(result) && !showMessages}
        title={jsonCell && result ? result.columns[jsonCell.col] : ''}
        text={jsonCell && result ? String(result.rows[jsonCell.row]?.[jsonCell.col] ?? '') : ''}
        onClose={() => setJsonCell(null)}
      />
    </Stack>
  );
}
