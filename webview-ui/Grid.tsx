import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CellValue } from '../src/shared/types';
import { isJsonText, tokenizeJson } from './jsonText';

export const ROW_HEIGHT = 26;
const OVERSCAN = 12;
const MIN_COL = 60;
const MAX_INITIAL_COL = 320;

export interface GridRow {
  readonly key: string;
  readonly cells: readonly CellValue[];
  readonly state?: 'deleted' | 'inserted';
  /** Columns with unsaved changes in this row. */
  readonly changed?: ReadonlySet<number>;
  /** Columns of a new row that will use the database default. */
  readonly defaults?: ReadonlySet<number>;
}

export interface GridProps {
  readonly columns: readonly string[];
  readonly rows: readonly GridRow[];
  readonly rowNumberOffset?: number;
  readonly sort?: { readonly column: string; readonly descending: boolean } | null;
  readonly onSort?: (column: string) => void;
  readonly selectedRow?: number | null;
  readonly onSelectRow?: (index: number) => void;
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
  /** Key presses on the focused grid (not inside editors), e.g. Space/Enter to inspect the selected row. */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/** One-line, syntax-colored JSON for a grid cell. */
function JsonInline({ text }: { readonly text: string }) {
  return (
    <span className="json-inline">
      {tokenizeJson(text).map((token, i) => (
        <span key={i} className={`j-${token.kind}`}>
          {token.text}
        </span>
      ))}
    </span>
  );
}

export function formatCell(value: CellValue): string {
  if (value === null) return 'NULL';
  return typeof value === 'string' ? value : String(value);
}

function initialWidths(columns: readonly string[], rows: readonly GridRow[]): number[] {
  const sample = rows.slice(0, 50);
  return columns.map((name, i) => {
    const longest = sample.reduce((max, r) => Math.max(max, formatCell(r.cells[i] ?? null).length), name.length);
    return Math.min(MAX_INITIAL_COL, Math.max(MIN_COL, longest * 7.5 + 24));
  });
}

/** Virtualized grid: only rows in view are rendered, so large results stay fast. */
export function Grid(props: GridProps) {
  const { columns, rows } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [widths, setWidths] = useState<number[] | null>(null);
  const colWidths = useMemo(
    () => (widths && widths.length === columns.length ? widths : initialWidths(columns, rows)),
    [widths, columns, rows],
  );

  // When a new row is appended (for example "+ Row"), bring it into view.
  const previousCount = useRef(rows.length);
  useEffect(() => {
    const el = scroller.current;
    if (el && rows.length > previousCount.current && rows[rows.length - 1]?.state === 'inserted') {
      el.scrollTop = el.scrollHeight;
    }
    previousCount.current = rows.length;
  }, [rows]);

  // Keep the selected row visible when the selection moves by keyboard.
  useEffect(() => {
    const el = scroller.current;
    const index = props.selectedRow;
    if (!el || index === null || index === undefined) return;
    const header = ROW_HEIGHT;
    const top = index * ROW_HEIGHT + header;
    if (top < el.scrollTop + header) {
      el.scrollTop = top - header;
    } else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
      el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
    }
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
  const template = `56px ${colWidths.map((w) => `${w}px`).join(' ')}`;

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

  return (
    <div
      className="grid-scroll"
      ref={scroller}
      onScroll={onScroll}
      role="grid"
      aria-rowcount={rows.length}
      tabIndex={0}
      onKeyDown={props.onKeyDown}
      style={{ outline: 'none' }}
    >
      <div className="grid-header" style={{ gridTemplateColumns: template }} role="row">
        <div className="cell rownum" />
        {columns.map((name, i) => {
          const sorted = props.sort?.column === name;
          return (
            <div key={`${name}-${i}`} className="cell header" role="columnheader" title={name}>
              <button
                className="header-label"
                disabled={!props.onSort}
                onClick={() => props.onSort?.(name)}
              >
                {name}
                {sorted ? (props.sort?.descending ? ' ▼' : ' ▲') : ''}
              </button>
              <span className="resizer" onMouseDown={(e) => startResize(i, e.clientX)} />
            </div>
          );
        })}
      </div>
      <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
        {rows.slice(first, last).map((row, offset) => {
          const index = first + offset;
          const classes = ['grid-row', row.state ?? '', props.selectedRow === index ? 'selected' : ''].join(' ');
          return (
            <div
              key={row.key}
              className={classes}
              role="row"
              style={{ gridTemplateColumns: template, top: index * ROW_HEIGHT }}
              onClick={() => props.onSelectRow?.(index)}
            >
              <div className="cell rownum" onDoubleClick={() => props.onRowActivate?.(index)} title={props.onRowActivate ? 'Double-click to edit the row' : undefined}>{row.state === 'inserted' ? '+' : (props.rowNumberOffset ?? 0) + index + 1}</div>
              {row.cells.map((value, col) => {
                const editor = props.renderEditor?.(index, col);
                const changed = row.changed?.has(col) ? ' changed' : '';
                const isDefault = row.defaults?.has(col) ?? false;
                const text = isDefault ? 'DEFAULT' : formatCell(value);
                const json = !isDefault && !editor && isJsonText(value);
                const link = !editor && !isDefault && value !== null && row.state !== 'inserted' ? props.links?.get(col) : undefined;
                return (
                  <div
                    key={col}
                    role="gridcell"
                    className={`cell${value === null || isDefault ? ' null' : ''}${changed}${editor ? ' editing' : ''}${json ? ' json' : ''}${link ? ' link' : ''}`}
                    title={editor ? undefined : text}
                    onDoubleClick={() => props.onCellActivate?.(index, col)}
                  >
                    {editor ?? (json ? <JsonInline text={text} /> : text)}
                    {link && props.onFollowLink && (
                      <button
                        type="button"
                        className="cell-view-button"
                        title={`Open the referenced row in ${link.refTable}`}
                        aria-label={`Open the referenced row in ${link.refTable}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onFollowLink?.(index, col);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        →
                      </button>
                    )}
                    {json && props.onCellView && (
                      <button
                        type="button"
                        className="cell-view-button"
                        title="View JSON"
                        aria-label="View JSON"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onCellView?.(index, col);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        {'{ }'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
