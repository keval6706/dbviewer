import { IconArrowDown, IconArrowUp, IconArrowsSort } from '@tabler/icons-react';
import { useState, type DragEvent, type MouseEvent } from 'react';
import type { DropSide } from './columnLayout';
import { modKey } from './GridContextMenu';
import type { CellRange } from './selection';
import { shortTypeName } from './valueKinds';

export interface GridHeaderProps {
  /** Data column names. */
  readonly columns: readonly string[];
  /** Database type per data column, shown dimmed after the name when known. */
  readonly types?: readonly (string | undefined)[];
  /** Data column index per view column. */
  readonly visible: readonly number[];
  readonly pinnedCount: number;
  /** Sticky left offset per pinned view column. */
  readonly offsets: readonly number[];
  readonly template: string;
  readonly sort?: { readonly column: string; readonly descending: boolean } | null;
  readonly onSort?: (column: string) => void;
  /** Selected rectangle in view columns. */
  readonly range: CellRange | null;
  readonly onSelectAll: () => void;
  readonly onSelectColumn: (viewCol: number, extend: boolean) => void;
  /** Right-click on a header: select the column unless it is already selected. */
  readonly onColumnContextMenu: (viewCol: number) => void;
  readonly onResizeStart: (viewCol: number, startX: number) => void;
  /** Double-click on a resize handle. */
  readonly onAutofit: (viewCol: number) => void;
  readonly onMove: (fromView: number, toView: number, side: DropSide) => void;
}

/** Type of the drag payload, so drops of anything else (files, text) are ignored. */
const DRAG_TYPE = 'application/x-data-studio-column';

interface DropTarget {
  readonly col: number;
  readonly side: DropSide;
}

const sideOf = (event: DragEvent<HTMLElement>): DropSide => {
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientX < box.left + box.width / 2 ? 'before' : 'after';
};

/** Sticky header row: sortable labels, column selection, drag to reorder and resize handles. */
export function GridHeader(props: GridHeaderProps) {
  const { columns, range, visible } = props;
  const [dragged, setDragged] = useState<number | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const mod = modKey();
  const click = (event: MouseEvent<HTMLButtonElement>, viewCol: number, name: string) => {
    // Without sorting, a plain click selects the column; with it, Ctrl/Cmd+click does.
    if (event.metaKey || event.ctrlKey || event.shiftKey || !props.onSort) {
      props.onSelectColumn(viewCol, event.shiftKey);
    } else {
      props.onSort(name);
    }
  };
  const hint = `${props.onSort ? `Click to sort · ${mod}click to select the column` : 'Click to select the column'} · drag to move`;
  const endDrag = () => {
    setDragged(null);
    setDrop(null);
  };
  return (
    <div className="grid-header" style={{ gridTemplateColumns: props.template }} role="row">
      <div className="cell rownum corner" title={`Select all (${mod}A)`} onClick={props.onSelectAll} />
      {visible.map((d, v) => {
        const name = columns[d] ?? '';
        const sorted = props.sort?.column === name;
        const inRange = range !== null && v >= range.left && v <= range.right;
        const type = props.types?.[d];
        const pinned = v < props.pinnedCount;
        const dropClass = drop?.col === v && dragged !== v ? ` drop-${drop.side}` : '';
        const className = [
          'cell header',
          sorted ? 'sorted' : '',
          inRange ? 'in-range' : '',
          pinned ? 'pinned' : '',
          pinned && v === props.pinnedCount - 1 ? 'pinned-last' : '',
          dragged === v ? 'dragging' : '',
        ].filter(Boolean).join(' ') + dropClass;
        return (
          <div
            key={`${name}-${d}`}
            className={className}
            style={pinned ? { left: props.offsets[v] } : undefined}
            role="columnheader"
            aria-sort={sorted ? (props.sort?.descending ? 'descending' : 'ascending') : undefined}
            onContextMenu={() => props.onColumnContextMenu(v)}
            onDragOver={(event) => {
              if (dragged === null || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              const side = sideOf(event);
              if (drop?.col !== v || drop.side !== side) setDrop({ col: v, side });
            }}
            onDrop={(event) => {
              if (dragged === null || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              if (dragged !== v) props.onMove(dragged, v, sideOf(event));
              endDrag();
            }}
          >
            <button
              className="header-label"
              draggable
              title={`${name}${type ? ` (${type})` : ''}${pinned ? ' · pinned' : ''}\n${hint}`}
              onClick={(e) => click(e, v, name)}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG_TYPE, String(v));
                event.dataTransfer.effectAllowed = 'move';
                setDragged(v);
              }}
              onDragEnd={endDrag}
            >
              <span className="header-name">{name}</span>
              {type && <span className="header-type">{shortTypeName(type)}</span>}
              <SortMark sorted={sorted} sortable={Boolean(props.onSort)} descending={props.sort?.descending ?? false} />
            </button>
            <span
              className="resizer"
              title="Drag to resize · double-click to fit"
              onMouseDown={(e) => {
                e.preventDefault();
                props.onResizeStart(v, e.clientX);
              }}
              onDoubleClick={() => props.onAutofit(v)}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Sort direction at the right edge of the header: an arrow when sorted, a faint hint on hover otherwise. */
function SortMark(props: { readonly sorted: boolean; readonly sortable: boolean; readonly descending: boolean }) {
  const { sorted, sortable, descending } = props;
  if (!sorted) {
    if (!sortable) return null;
    return <IconArrowsSort className="sort-mark hint" size={13} stroke={1.75} aria-hidden />;
  }
  const Icon = descending ? IconArrowDown : IconArrowUp;
  return <Icon className="sort-mark" size={13} stroke={2.25} aria-label={descending ? 'sorted descending' : 'sorted ascending'} />;
}
