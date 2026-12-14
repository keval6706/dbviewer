import type { MouseEvent, ReactNode } from 'react';
import type { CellValue } from '../../src/shared/types';
import { isJsonText, tokenizeJson } from '../jsonText';
import type { CellRange, GridSelection } from './selection';
import type { ValueKind } from './valueKinds';

export const ROW_HEIGHT = 26;

export interface GridRow {
  readonly key: string;
  readonly cells: readonly CellValue[];
  /** Shown instead of the row's position, e.g. its place in a file when only some rows are shown. */
  readonly number?: number;
  readonly state?: 'deleted' | 'inserted';
  /** Columns with unsaved changes in this row. */
  readonly changed?: ReadonlySet<number>;
  /** Columns of a new row that will use the database default. */
  readonly defaults?: ReadonlySet<number>;
}

export function formatCell(value: CellValue): string {
  if (value === null) return 'NULL';
  return typeof value === 'string' ? value : String(value);
}

const MAX_NULL_TEXT = 20;

/** How SQL NULL is shown: the `dataStudio.grid.nullText` setting, passed in by the host page. */
export function nullText(): string {
  const text = typeof document === 'undefined' ? undefined : document.body?.dataset.nullText;
  return text ? text.slice(0, MAX_NULL_TEXT) : 'NULL';
}

/** SQL NULL and DEFAULT render as a dim badge, so they never look like the text 'NULL' or 'DEFAULT'. */
function Marker({ text, kind }: { readonly text: string; readonly kind: 'null' | 'default' }) {
  return <span className={`cell-marker ${kind}`}>{text}</span>;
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

/** Mouse handlers for selecting cells and rows, in view columns; see useGridSelection. */
export interface RowSelectionHandlers {
  readonly cellDown: (event: MouseEvent<HTMLElement>, row: number, col: number) => void;
  readonly cellEnter: (row: number, col: number) => void;
  readonly rowDown: (event: MouseEvent<HTMLElement>, row: number) => void;
  readonly rowEnter: (row: number) => void;
  readonly ensureCell: (row: number, col: number) => void;
  readonly ensureRow: (row: number) => void;
}

export interface GridRowViewProps {
  readonly row: GridRow;
  readonly index: number;
  readonly template: string;
  /** Data column index per view column: which cells show, in which order. */
  readonly visible: readonly number[];
  readonly pinnedCount: number;
  /** Sticky left offset per pinned view column. */
  readonly offsets: readonly number[];
  readonly rowNumber: number;
  /** Selection and range in view columns. */
  readonly selection: GridSelection | null;
  readonly range: CellRange | null;
  readonly handlers: RowSelectionHandlers;
  /** The callbacks below, links and kinds use data column indexes. */
  readonly renderEditor?: (rowIndex: number, colIndex: number) => ReactNode | null;
  readonly onCellActivate?: (rowIndex: number, colIndex: number) => void;
  readonly onRowActivate?: (rowIndex: number) => void;
  readonly onCellView?: (rowIndex: number, colIndex: number) => void;
  readonly links?: ReadonlyMap<number, { readonly refTable: string }>;
  readonly onFollowLink?: (rowIndex: number, colIndex: number) => void;
  /** Value kind per column, for alignment and color. */
  readonly kinds?: readonly ValueKind[];
  /** Text shown for SQL NULL. */
  readonly nullLabel?: string;
}

function CellButton(props: { readonly title: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      className="cell-view-button"
      title={props.title}
      aria-label={props.title}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {props.children}
    </button>
  );
}

/** One virtualized grid row: row number plus cells, with selection highlight. */
export function GridRowView(props: GridRowViewProps) {
  const { row, index, range, selection, handlers } = props;
  const active = selection?.anchor;
  const rowInRange = range !== null && index >= range.top && index <= range.bottom;
  const classes = ['grid-row', row.state ?? '', active?.row === index ? 'selected' : ''].join(' ');
  return (
    <div className={classes} role="row" style={{ gridTemplateColumns: props.template, top: index * ROW_HEIGHT }}>
      <div
        className={`cell rownum${rowInRange ? ' in-range' : ''}`}
        onMouseDown={(e) => handlers.rowDown(e, index)}
        onMouseEnter={() => handlers.rowEnter(index)}
        onContextMenu={() => handlers.ensureRow(index)}
        onDoubleClick={() => props.onRowActivate?.(index)}
        title={props.onRowActivate ? 'Click to select the row, double-click to edit it' : 'Click to select the row'}
      >
        {row.state === 'inserted' ? '+' : props.rowNumber}
      </div>
      {props.visible.map((col, view) => {
        const value = row.cells[col] ?? null;
        const pinned = view < props.pinnedCount;
        const editor = props.renderEditor?.(index, col);
        const isDefault = row.defaults?.has(col) ?? false;
        const isNull = value === null && !isDefault;
        const text = isDefault ? 'DEFAULT' : formatCell(value);
        const json = !isDefault && !editor && isJsonText(value);
        const kind = isDefault || isNull ? undefined : props.kinds?.[col];
        const link = !editor && !isDefault && value !== null && row.state !== 'inserted' ? props.links?.get(col) : undefined;
        const selected = rowInRange && range !== null && view >= range.left && view <= range.right;
        const isActive = active?.row === index && active.col === view;
        const className = [
          'cell',
          value === null || isDefault ? 'null' : '',
          kind && kind !== 'text' ? `k-${kind}` : '',
          row.changed?.has(col) ? 'changed' : '',
          editor ? 'editing' : '',
          json ? 'json' : '',
          link ? 'link' : '',
          selected ? 'sel' : '',
          isActive ? 'active' : '',
          pinned ? 'pinned' : '',
          pinned && view === props.pinnedCount - 1 ? 'pinned-last' : '',
        ].filter(Boolean).join(' ');
        return (
          <div
            key={col}
            role="gridcell"
            aria-selected={selected}
            className={className}
            style={pinned ? { left: props.offsets[view] } : undefined}
            title={editor ? undefined : isDefault ? 'DEFAULT (the column default)' : isNull ? 'NULL (no value)' : text}
            onMouseDown={(e) => handlers.cellDown(e, index, view)}
            onMouseEnter={() => handlers.cellEnter(index, view)}
            onContextMenu={() => handlers.ensureCell(index, view)}
            onDoubleClick={() => props.onCellActivate?.(index, col)}
          >
            {editor ??
              (isDefault ? <Marker kind="default" text="DEFAULT" />
              : isNull ? <Marker kind="null" text={props.nullLabel ?? 'NULL'} />
              : json ? <JsonInline text={text} />
              : text)}
            {link && props.onFollowLink && (
              <CellButton title={`Open the referenced row in ${link.refTable}`} onClick={() => props.onFollowLink?.(index, col)}>
                →
              </CellButton>
            )}
            {json && props.onCellView && (
              <CellButton title="View JSON" onClick={() => props.onCellView?.(index, col)}>
                {'{ }'}
              </CellButton>
            )}
          </div>
        );
      })}
    </div>
  );
}
