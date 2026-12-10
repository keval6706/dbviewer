import '@mantine/charts/styles.css';
import { AreaChart, BarChart, LineChart, PieChart, ScatterChart } from '@mantine/charts';
import { Alert, Box, Group, MultiSelect, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { IconChartBar, IconInfoCircle } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { CellValue } from '../../../src/shared/types';
import {
  type Aggregate,
  CHART_ROW_LIMIT,
  type ChartKind,
  type ChartSpec,
  defaultSpec,
  numericColumns,
  pieSlices,
  scatterSeries,
  shapeChartData,
  withKind,
} from './chartData';

export interface ChartPanelProps {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
}

const KINDS: { value: ChartKind; label: string }[] = [
  { value: 'bar', label: 'Bar' },
  { value: 'line', label: 'Line' },
  { value: 'area', label: 'Area' },
  { value: 'pie', label: 'Pie' },
  { value: 'scatter', label: 'Scatter' },
];

const AGGREGATES: { value: Aggregate; label: string }[] = [
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'count', label: 'Count' },
];

function ChartView({ columns, rows, spec }: ChartPanelProps & { readonly spec: ChartSpec }) {
  const data = useMemo(() => shapeChartData(columns, rows, spec), [columns, rows, spec]);
  const xName = columns[spec.x] ?? '';
  if (spec.kind === 'scatter') {
    return (
      <ScatterChart
        h="100%"
        data={scatterSeries(columns, rows, spec).map((s) => ({ ...s, data: [...s.data] }))}
        dataKey={{ x: 'x', y: 'y' }}
        labels={{ x: xName, y: spec.ys.length === 1 ? columns[spec.ys[0]] : undefined }}
        withLegend={spec.ys.length > 1}
      />
    );
  }
  if (spec.kind === 'pie') {
    const { slices } = pieSlices(data);
    return slices.length ? (
      <Group justify="center" h="100%">
        <PieChart data={slices} withTooltip withLabelsLine withLabels labelsType="percent" size={260} tooltipDataSource="segment" />
      </Group>
    ) : (
      <Text c="dimmed" size="sm" p="md">
        There are no positive values to draw as slices.
      </Text>
    );
  }
  const common = {
    h: '100%',
    data: data.points.map((p) => ({ ...p })),
    dataKey: 'x',
    series: data.series.map((s) => ({ name: s.key, label: s.label, color: s.color })),
    withLegend: data.series.length > 1,
    xAxisLabel: xName,
    tickLine: 'xy' as const,
  };
  if (spec.kind === 'line') return <LineChart {...common} curveType="linear" />;
  if (spec.kind === 'area') return <AreaChart {...common} />;
  return <BarChart {...common} />;
}

function notesFor(spec: ChartSpec, rows: readonly (readonly CellValue[])[], columns: readonly string[]): string[] {
  const notes: string[] = [];
  if (rows.length > CHART_ROW_LIMIT) notes.push(`Showing the first ${CHART_ROW_LIMIT.toLocaleString()} of ${rows.length.toLocaleString()} rows.`);
  if (spec.kind !== 'scatter' && shapeChartData(columns, rows, spec).aggregated) {
    notes.push(`Rows with the same ${columns[spec.x]} are combined (${AGGREGATES.find((a) => a.value === spec.aggregate)?.label.toLowerCase()}).`);
  }
  if (spec.kind === 'pie' && spec.ys.length > 1) notes.push(`A pie shows one column: ${columns[spec.ys[0]]}.`);
  if (spec.kind === 'pie' && pieSlices(shapeChartData(columns, rows, spec)).dropped > 0) notes.push('Zero and negative values are left out of the pie.');
  return notes;
}

/** Chart of a result: type, X column, Y columns and how repeated X values are combined. */
export function ChartPanel({ columns, rows }: ChartPanelProps) {
  const numeric = useMemo(() => numericColumns(columns.length, rows), [columns, rows]);
  const [spec, setSpec] = useState<ChartSpec | null>(() => defaultSpec(numeric));

  if (!spec) {
    return (
      <Stack align="center" justify="center" h="100%" gap="xs">
        <IconChartBar size={32} stroke={1.2} opacity={0.5} />
        <Text c="dimmed" size="sm">
          This result has no numeric columns to chart.
        </Text>
      </Stack>
    );
  }

  const columnOptions = columns.map((name, i) => ({ value: String(i), label: name }));
  const yOptions = columnOptions.filter((_, i) => numeric[i] && i !== spec.x);
  const update = (change: Partial<ChartSpec>) => setSpec({ ...spec, ...change });
  const notes = notesFor(spec, rows, columns);

  return (
    <Stack gap={0} h="100%" style={{ minHeight: 0 }}>
      <Group gap="sm" px="sm" py={6} wrap="wrap" align="flex-end" className="toolbar">
        <SegmentedControl size="xs" data={KINDS} value={spec.kind} onChange={(v) => setSpec(withKind(spec, v as ChartKind, numeric))} />
        <Select
          size="xs"
          w={160}
          label={spec.kind === 'scatter' ? 'X (numeric)' : 'X axis'}
          data={spec.kind === 'scatter' ? columnOptions.filter((_, i) => numeric[i]) : columnOptions}
          value={String(spec.x)}
          allowDeselect={false}
          onChange={(v) => v !== null && update({ x: Number(v), ys: spec.ys.filter((y) => y !== Number(v)) })}
        />
        <MultiSelect
          size="xs"
          miw={200}
          maw={420}
          label="Y columns"
          data={yOptions}
          value={spec.ys.map(String)}
          onChange={(v) => update({ ys: v.map(Number) })}
          placeholder={spec.ys.length ? undefined : 'Pick a numeric column'}
        />
        {spec.kind !== 'scatter' && (
          <Select size="xs" w={120} label="Combine" data={AGGREGATES} value={spec.aggregate} allowDeselect={false} onChange={(v) => v && update({ aggregate: v as Aggregate })} />
        )}
      </Group>
      {notes.length > 0 && (
        <Alert color="blue" variant="light" radius={0} py={4} icon={<IconInfoCircle size={14} />}>
          <Text size="xs">{notes.join(' ')}</Text>
        </Alert>
      )}
      <Box p="sm" style={{ flex: 1, minHeight: 200 }}>
        {spec.ys.length === 0 ? (
          <Text c="dimmed" size="sm">
            Pick at least one Y column.
          </Text>
        ) : (
          <ChartView columns={columns} rows={rows} spec={spec} />
        )}
      </Box>
    </Stack>
  );
}
