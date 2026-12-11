import { Group, Text, UnstyledButton } from '@mantine/core';
import { Fragment, useMemo } from 'react';
import type { CellValue } from '../../src/shared/types';
import { copyWithNotice } from './clipboard';
import type { GridRow } from './GridRowView';
import { cellCount, selectedCells, type CellRange } from './selection';
import { computeStats, type SelectionStats } from './stats';

/** Above this many cells only the count is shown, to keep selection changes instant. */
const MAX_STATS_CELLS = 1_000_000;

export interface SelectionStatusProps {
  readonly range: CellRange | null;
  readonly rows: readonly GridRow[];
}

/** True when the status line has something to show: more than one selected cell. */
export function hasSelectionStatus(range: CellRange | null): range is CellRange {
  return range !== null && cellCount(range) > 1;
}

function* values(range: CellRange, rows: readonly GridRow[]): Generator<CellValue> {
  for (const { row, col } of selectedCells(range)) {
    yield rows[row]?.cells[col] ?? null;
  }
}

function statItems(stats: SelectionStats): { label: string; value: string }[] {
  const items = [{ label: 'Count', value: String(stats.count) }];
  if (stats.sum !== null && stats.avg !== null && stats.min !== null && stats.max !== null) {
    items.push(
      { label: 'Sum', value: stats.sum },
      { label: 'Avg', value: stats.avg },
      { label: 'Min', value: stats.min },
      { label: 'Max', value: stats.max },
    );
  } else {
    items.push({ label: 'Distinct', value: String(stats.distinct) });
  }
  if (stats.nulls > 0) items.push({ label: 'NULLs', value: String(stats.nulls) });
  return items;
}

/** "Count 12 · Sum … · Avg … · Min … · Max …" for the selected cells; click a figure to copy it. */
export function SelectionStatus({ range, rows }: SelectionStatusProps) {
  const items = useMemo(() => {
    if (!hasSelectionStatus(range)) return [];
    if (cellCount(range) > MAX_STATS_CELLS) return [{ label: 'Cells', value: String(cellCount(range)) }];
    return statItems(computeStats(values(range, rows)));
  }, [range, rows]);
  if (items.length === 0) return null;
  return (
    <Group gap={6} wrap="nowrap" className="selection-status" aria-label="Selection totals">
      {items.map((item, i) => (
        <Fragment key={item.label}>
          {i > 0 && (
            <Text span size="xs" c="dimmed">
              ·
            </Text>
          )}
          <UnstyledButton
            className="selection-stat"
            title={`Copy ${item.label.toLowerCase()}: ${item.value}`}
            onClick={() => void copyWithNotice(item.value, `${item.label.toLowerCase()} ${item.value}`)}
          >
            <Text span size="xs" c="dimmed">
              {item.label}
            </Text>{' '}
            <Text span size="xs">
              {item.value}
            </Text>
          </UnstyledButton>
        </Fragment>
      ))}
    </Group>
  );
}
