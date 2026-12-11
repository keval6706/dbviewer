import { Menu } from '@mantine/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Dialect } from '../src/shared/types';
import { isTypingTarget } from './features/inspector/keys';
import { copyWithNotice } from './grid/clipboard';
import { COPY_FORMATS, formatCopy, toColumnNames, toTsv, type CopyFormat, type CopyTable } from './grid/copyFormats';
import { GridContextMenuDropdown, type GridMenuContext, type GridMenuItem } from './grid/GridContextMenu';
import { GridHeader } from './grid/GridHeader';
import { formatCell, GridRowView, nullText, ROW_HEIGHT, type GridRow } from './grid/GridRowView';
import { gridKey } from './grid/gridKeys';
import { cellCount, extractBlock, selectAll, selectedColumns, type CellBlock, type CellRange } from './grid/selection';
import { useGridSelection } from './grid/useGridSelection';
import { columnValueKinds, SAMPLE_ROWS, shortTypeName } from './grid/valueKinds';

export { formatCell, ROW_HEIGHT, type GridRow };
export type { GridMenuContext, GridMenuItem } from './grid/GridContextMenu';
export type { CellRange } from './grid/selection';

const OVERSCAN = 12;
const MIN_COL = 60;
const MAX_INITIAL_COL = 320;
const ROWNUM_WIDTH = 56;

export interface GridProps {
  readonly columns: readonly string[];
  /**
   * Database type per column, when known: shown in the header and used to align and color values.
   * Without it, numbers and booleans are recognized from the values.
   */
  readonly columnTypes?: readonly (string | undefined)[];
  readonly rows: readonly GridRow[];
  readonly rowNumberOffset?: number;
  readonly sort?: { readonly column: string; readonly descending: boolean } | null;
  readonly onSort?: (column: string) => void;
  /** Row of the active cell. Controlled when given: setting it moves the active cell, null clears the selection. */
  readonly selectedRow?: number | null;
  readonly onSelectRow?: (index: number) => void;
  /** Called with the selected rectangle (null when nothing is selected), e.g. to show totals. */
  readonly onSelectionChange?: (range: CellRange | null) => void;
  /** Extra right-click menu entries for the current selection, shown below the copy entries. */
  readonly contextMenuItems?: (context: GridMenuContext) => readonly GridMenuItem[];
  /** For "Copy As" SQL: identifier quoting and string escaping. ANSI double quotes when unknown. */
  readonly dialect?: Dialect;
  /** For "Copy As" SQL INSERT; `table_name` when unknown. */
  readonly table?: CopyTable;
  /** Render an inline editor for the cell, or null to show the value. */
  readonly renderEditor?: (rowIndex: number, colIndex: number) => ReactNode | null;
  readonly onCellActivate?: (rowIndex: number, colIndex: number) => void;
  /** Double-click on the row number. */
  readonly onRowActivate?: (rowIndex: number) => void;
  /** Opens the JSON viewer for a cell holding a JSON object or array. */
  readonly onCellView?: (rowIndex: number, colIndex: number) => void;
  /** Columns that are foreign keys; their non-NULL cells get a link to the referenced row. */
  readonly links?: ReadonlyMap<number, { readonly refTable: string }>;
  readonly onFollowLink?: (rowIndex: number, colIndex: number) => void;
  /**
   * Key presses on the focused grid (not inside editors), e.g. Space/Enter to inspect the selected row.
   * Runs before the grid's own keys; call preventDefault() to stop the grid handling the key.
   * `range` is the selected rectangle at the time of the key press.
   */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>, range: CellRange | null) => void;
}

function initialWidths(columns: readonly string[], rows: readonly GridRow[], types?: readonly (string | undefined)[]): number[] {
  const sample = rows.slice(0, 50);
  return columns.map((name, i) => {
    const type = types?.[i];
    // The header type label is smaller than the name, so it counts for a bit less.
    const header = name.length + (type ? Math.ceil(shortTypeName(type).length * 0.85) + 2 : 0);
    const longest = sample.reduce((max, r) => Math.max(max, formatCell(r.cells[i] ?? null).length), header);
    return Math.min(MAX_INITIAL_COL, Math.max(MIN_COL, longest * 7.5 + 24));
  });
}

/** Scrolls the grid so the cell at (row, col) is visible below the sticky header and right of the row numbers. */
function scrollCellIntoView(el: HTMLDivElement, row: number, col: number | null, widths: readonly number[]): void {
  const top = row * ROW_HEIGHT + ROW_HEIGHT;
  if (top < el.scrollTop + ROW_HEIGHT) {
    el.scrollTop = top - ROW_HEIGHT;
  } else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
    el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }
  if (col === null) return;
  const left = ROWNUM_WIDTH + widths.slice(0, col).reduce((a, b) => a + b, 0);
  const right = left + (widths[col] ?? 0);
  if (left < el.scrollLeft + ROWNUM_WIDTH) {
    el.scrollLeft = left - ROWNUM_WIDTH;
  } else if (right > el.scrollLeft + el.clientWidth) {
    el.scrollLeft = Math.min(left - ROWNUM_WIDTH, right - el.clientWidth);
  }
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/**
 * Virtualized grid: only rows in view are rendered, so large results stay fast.
 * Cells can be selected like a spreadsheet (click, Shift+click, drag, keyboard) and copied in several formats.
 */
export function Grid(props: GridProps) {
  const { columns, rows } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [widths, setWidths] = useState<number[] | null>(null);
  const colWidths = useMemo(
    () => (widths && widths.length === columns.length ? widths : initialWidths(columns, rows, props.columnTypes)),
    [widths, columns, rows, props.columnTypes],
  );
  const bounds = useMemo(() => ({ rows: rows.length, cols: columns.length }), [rows.length, columns.length]);
  const kinds = useMemo(() => columnValueKinds(props.columnTypes, rows.slice(0, SAMPLE_ROWS).map((r) => r.cells)), [props.columnTypes, rows]);
  const nullLabel = useMemo(nullText, []);
  const sel = useGridSelection({
    bounds,
    selectedRow: props.selectedRow,
    onSelectRow: props.onSelectRow,
    onSelectionChange: props.onSelectionChange,
  });
  const { selection, range } = sel;

  // When a new row is appended (for example "+ Row"), bring it into view.
  const previousCount = useRef(rows.length);
  useEffect(() => {
    const el = scroller.current;
    if (el && rows.length > previousCount.current && rows[rows.length - 1]?.state === 'inserted') {
      el.scrollTop = el.scrollHeight;
    }
    previousCount.current = rows.length;
  }, [rows]);

  // Keep the active row visible when the consumer moves it (e.g. the row inspector's next/previous).
  useEffect(() => {
    const el = scroller.current;
    const row = props.selectedRow;
    if (el && row !== null && row !== undefined) scrollCellIntoView(el, row, null, colWidths);
  }, [props.selectedRow]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (el) {
      setScrollTop(el.scrollTop);
      setViewport(el.clientHeight);
    }
  }, []);

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN);
  const template = `${ROWNUM_WIDTH}px ${colWidths.map((w) => `${w}px`).join(' ')}`;

  const startResize = (index: number, startX: number) => {
    const startWidth = colWidths[index];
    const move = (e: MouseEvent) => {
      const next = [...colWidths];
      next[index] = Math.max(MIN_COL, startWidth + e.clientX - startX);
      setWidths(next);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const block = (r: CellRange): CellBlock => extractBlock(r, columns, (row, col) => rows[row]?.cells[col] ?? null);

  const copy = (format: CopyFormat) => {
    if (!range) return;
    const label = COPY_FORMATS.find((f) => f.format === format)?.label ?? format;
    const what = format === 'tsv' ? plural(cellCount(range), 'cell') : `${plural(cellCount(range), 'cell')} as ${label}`;
    void copyWithNotice(formatCopy(format, block(range), { dialect: props.dialect, table: props.table }), what);
  };

  const copyColumnNames = () => {
    if (!range) return;
    const names = selectedColumns(range).map((c) => columns[c] ?? '');
    void copyWithNotice(toColumnNames({ columns: names, rows: [] }, false), plural(names.length, 'column name'));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    props.onKeyDown?.(event, range);
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    const pageRows = Math.max(1, Math.floor((scroller.current?.clientHeight ?? viewport) / ROW_HEIGHT) - 2);
    const result = gridKey(event, selection, bounds, pageRows);
    if (!result) return;
    event.preventDefault();
    if (result.kind === 'copy') {
      copy('tsv');
    } else {
      sel.setSelection(result.selection);
      // Keyboard moves keep the moving corner in view; mouse selections never scroll.
      const focus = result.selection?.focus;
      const selectAllKey = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a';
      if (focus && scroller.current && !selectAllKey) scrollCellIntoView(scroller.current, focus.row, focus.col, colWidths);
    }
  };

  // Edit > Copy from the VS Code menu fires a copy event rather than a key press.
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!range || isTypingTarget(event.target) || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', toTsv(block(range), false));
  };

  const menuContext: GridMenuContext | null =
    selection && range ? { range, active: selection.anchor, columns: selectedColumns(range).map((c) => columns[c] ?? '') } : null;

  const focusGrid = () => scroller.current?.focus({ preventScroll: true });

  return (
    <Menu shadow="md" withinPortal>
      <Menu.ContextMenu>
        <div
          className="grid-scroll"
          ref={scroller}
          onScroll={onScroll}
          role="grid"
          aria-rowcount={rows.length}
          aria-multiselectable
          tabIndex={0}
          onKeyDown={onKeyDown}
          onCopy={onCopy}
          style={{ outline: 'none' }}
        >
          <GridHeader
            columns={columns}
            types={props.columnTypes}
            template={template}
            sort={props.sort}
            onSort={props.onSort}
            range={range}
            onSelectAll={() => {
              sel.setSelection(selectAll(bounds));
              focusGrid();
            }}
            onSelectColumn={(col, extend) => {
              sel.selectColumn(col, extend);
              focusGrid();
            }}
            onColumnContextMenu={sel.ensureColumn}
            onResizeStart={startResize}
          />
          <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
            {rows.slice(first, last).map((row, offset) => {
              const index = first + offset;
              return (
                <GridRowView
                  key={row.key}
                  row={row}
                  index={index}
                  template={template}
                  rowNumber={(props.rowNumberOffset ?? 0) + index + 1}
                  selection={selection}
                  range={range}
                  handlers={sel}
                  renderEditor={props.renderEditor}
                  onCellActivate={props.onCellActivate}
                  onRowActivate={props.onRowActivate}
                  onCellView={props.onCellView}
                  links={props.links}
                  onFollowLink={props.onFollowLink}
                  kinds={kinds}
                  nullLabel={nullLabel}
                />
              );
            })}
          </div>
        </div>
      </Menu.ContextMenu>
      <GridContextMenuDropdown
        context={menuContext}
        onCopy={copy}
        onCopyColumnNames={copyColumnNames}
        extraItems={menuContext ? props.contextMenuItems?.(menuContext) : undefined}
      />
    </Menu>
  );
}

