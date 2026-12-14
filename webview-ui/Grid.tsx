import { Menu } from '@mantine/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react';
import type { Dialect } from '../src/shared/types';
import { isTypingTarget } from './features/inspector/keys';
import { copyWithNotice } from './grid/clipboard';
import { columnScrollLeft, toDataRange } from './grid/columnGeometry';
import type { ColumnLayout } from './grid/columnLayout';
import { columnMenuItems } from './grid/columnMenu';
import { COPY_FORMATS, formatCopy, toColumnNames, toTsv, type CopyFormat, type CopyTable } from './grid/copyFormats';
import { GridContextMenuDropdown, type GridMenuContext, type GridMenuItem } from './grid/GridContextMenu';
import { GridHeader } from './grid/GridHeader';
import { formatCell, GridRowView, nullText, ROW_HEIGHT, type GridRow } from './grid/GridRowView';
import { columnMoveKey, gridKey } from './grid/gridKeys';
import { cellCount, extractBlock, selectAll, selectedColumns, type CellBlock, type CellRange, type GridSelection } from './grid/selection';
import { useGridColumns } from './grid/useGridColumns';
import { useGridSelection } from './grid/useGridSelection';
import { columnValueKinds, SAMPLE_ROWS } from './grid/valueKinds';

export { formatCell, ROW_HEIGHT, type GridRow };
export type { GridMenuContext, GridMenuItem } from './grid/GridContextMenu';
export type { CellRange } from './grid/selection';
export type { ColumnLayout } from './grid/columnLayout';

const OVERSCAN = 12;
const MIN_ROWNUM_WIDTH = 56;
const ROWNUM_DIGIT_WIDTH = 9;
const ROWNUM_PADDING = 18;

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
  /**
   * Hidden, pinned and reordered columns and manual widths. Controlled when given (e.g. remembered
   * per table); otherwise the grid keeps its own layout until it is unmounted.
   */
  readonly columnLayout?: ColumnLayout;
  readonly onColumnLayoutChange?: (layout: ColumnLayout) => void;
}

/** Scrolls the grid so the cell at (row, view column) is visible below the header and right of the pinned columns. */
function scrollCellIntoView(el: HTMLDivElement, row: number, col: number | null, widths: readonly number[], pinnedCount: number, rowNumberWidth: number): void {
  const top = row * ROW_HEIGHT + ROW_HEIGHT;
  if (top < el.scrollTop + ROW_HEIGHT) {
    el.scrollTop = top - ROW_HEIGHT;
  } else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
    el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }
  if (col === null) return;
  const view = { scrollLeft: el.scrollLeft, clientWidth: el.clientWidth, rowNumberWidth };
  el.scrollLeft = columnScrollLeft(view, widths, col, pinnedCount);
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
  /** Columns (view indexes) a header right-click opened the menu on; null for other right-clicks. */
  const [headerTargets, setHeaderTargets] = useState<readonly number[] | null>(null);
  // The column hook moves the selection along with its columns; the selection hook needs the column count.
  const setSelectionRef = useRef<Dispatch<SetStateAction<GridSelection | null>> | null>(null);
  const rowNumberWidth = useMemo(() => {
    const largest = rows.reduce((max, row) => Math.max(max, row.number ?? 0), (props.rowNumberOffset ?? 0) + rows.length);
    return Math.max(MIN_ROWNUM_WIDTH, String(largest).length * ROWNUM_DIGIT_WIDTH + ROWNUM_PADDING);
  }, [rows, props.rowNumberOffset]);
  const cols = useGridColumns({
    columns,
    types: props.columnTypes,
    rows,
    layout: props.columnLayout,
    onLayoutChange: props.onColumnLayoutChange,
    setSelection: (update) => setSelectionRef.current?.(update),
    rowNumberWidth,
  });
  const { visible } = cols;
  const bounds = useMemo(() => ({ rows: rows.length, cols: visible.length }), [rows.length, visible.length]);
  const kinds = useMemo(() => columnValueKinds(props.columnTypes, rows.slice(0, SAMPLE_ROWS).map((r) => r.cells)), [props.columnTypes, rows]);
  const nullLabel = useMemo(nullText, []);
  const sel = useGridSelection({ bounds, selectedRow: props.selectedRow, onSelectRow: props.onSelectRow });
  setSelectionRef.current = sel.setSelection;
  const { selection, range } = sel;
  /** The selection in data columns: what the consumer, copying and the menu work with. */
  const dataRange = useMemo(() => (range ? toDataRange(range, visible) : null), [range, visible]);

  useEffect(() => {
    props.onSelectionChange?.(dataRange);
  }, [dataRange]);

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
    if (el && row !== null && row !== undefined) scrollCellIntoView(el, row, null, cols.widths, cols.pinnedCount, rowNumberWidth);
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

  const block = (r: CellRange): CellBlock => extractBlock(r, columns, (row, col) => rows[row]?.cells[col] ?? null);

  const copy = (format: CopyFormat) => {
    if (!dataRange) return;
    const label = COPY_FORMATS.find((f) => f.format === format)?.label ?? format;
    const count = plural(cellCount(dataRange), 'cell');
    void copyWithNotice(formatCopy(format, block(dataRange), { dialect: props.dialect, table: props.table }), format === 'tsv' ? count : `${count} as ${label}`);
  };

  const copyColumnNames = () => {
    if (!dataRange) return;
    const names = selectedColumns(dataRange).map((c) => columns[c] ?? '');
    void copyWithNotice(toColumnNames({ columns: names, rows: [] }, false), plural(names.length, 'column name'));
  };

  // After a keyboard move, the moved column (and the selection with it) is brought into view.
  const revealAfterMove = useRef(false);
  useEffect(() => {
    const el = scroller.current;
    if (!revealAfterMove.current || !el || !selection) return;
    revealAfterMove.current = false;
    scrollCellIntoView(el, selection.anchor.row, selection.anchor.col, cols.widths, cols.pinnedCount, rowNumberWidth);
  }, [selection]);

  /** Alt+Shift+Left/Right: moves the column of the active cell; the selection moves with it. */
  const moveKey = (event: KeyboardEvent<HTMLDivElement>): boolean => {
    const delta = columnMoveKey(event);
    if (delta === null || !selection) return false;
    event.preventDefault();
    // Keep VS Code from handling the key too (the webview forwards unhandled keys to the workbench).
    event.stopPropagation();
    revealAfterMove.current = cols.canMoveBy(selection.anchor.col, delta);
    cols.moveBy(selection.anchor.col, delta);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    props.onKeyDown?.(event, dataRange);
    if (event.defaultPrevented || event.target !== event.currentTarget || moveKey(event)) return;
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
      if (focus && scroller.current && !selectAllKey) scrollCellIntoView(scroller.current, focus.row, focus.col, cols.widths, cols.pinnedCount, rowNumberWidth);
    }
  };

  // Edit > Copy from the VS Code menu fires a copy event rather than a key press.
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!dataRange || isTypingTarget(event.target) || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', toTsv(block(dataRange), false));
  };

  const menuContext: GridMenuContext | null =
    selection && dataRange
      ? { range: dataRange, active: { row: selection.anchor.row, col: visible[selection.anchor.col] ?? 0 }, columns: selectedColumns(dataRange).map((c) => columns[c] ?? '') }
      : null;
  const wholeColumns = range !== null && range.top === 0 && range.bottom === rows.length - 1 && rows.length > 0;
  const columnTargets = headerTargets ?? (wholeColumns && range ? selectedColumns(range) : []);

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
          aria-colcount={visible.length}
          aria-multiselectable
          tabIndex={0}
          onKeyDown={onKeyDown}
          onCopy={onCopy}
          onContextMenuCapture={() => setHeaderTargets(null)}
          style={{ outline: 'none' }}
        >
          <GridHeader
            columns={columns}
            types={props.columnTypes}
            visible={visible}
            pinnedCount={cols.pinnedCount}
            offsets={cols.offsets}
            template={cols.template}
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
            onColumnContextMenu={(col) => {
              const keep = wholeColumns && range !== null && col >= range.left && col <= range.right;
              setHeaderTargets(keep && range ? selectedColumns(range) : [col]);
              sel.ensureColumn(col);
            }}
            onResizeStart={cols.startResize}
            onAutofit={cols.autofit}
            onMove={cols.moveTo}
          />
          <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
            {rows.slice(first, last).map((row, offset) => {
              const index = first + offset;
              return (
                <GridRowView
                  key={row.key}
                  row={row}
                  index={index}
                  template={cols.template}
                  visible={visible}
                  pinnedCount={cols.pinnedCount}
                  offsets={cols.offsets}
                  rowNumber={row.number ?? (props.rowNumberOffset ?? 0) + index + 1}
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
        columnItems={columnMenuItems(cols, columnTargets)}
        extraItems={menuContext ? props.contextMenuItems?.(menuContext) : undefined}
      />
    </Menu>
  );
}
