import type { MouseEvent } from 'react';
import { modKey } from './GridContextMenu';
import type { CellRange } from './selection';
import { shortTypeName } from './valueKinds';

export interface GridHeaderProps {
  readonly columns: readonly string[];
  /** Database type per column, shown dimmed after the name when known. */
  readonly types?: readonly (string | undefined)[];
  readonly template: string;
  readonly sort?: { readonly column: string; readonly descending: boolean } | null;
  readonly onSort?: (column: string) => void;
  readonly range: CellRange | null;
  readonly onSelectAll: () => void;
  readonly onSelectColumn: (col: number, extend: boolean) => void;
  /** Right-click on a header: select the column unless it is already selected. */
  readonly onColumnContextMenu: (col: number) => void;
  readonly onResizeStart: (col: number, startX: number) => void;
}

/** Sticky header row: sortable labels, column selection and resize handles. */
export function GridHeader(props: GridHeaderProps) {
  const { columns, range } = props;
  const mod = modKey();
  const click = (event: MouseEvent<HTMLButtonElement>, col: number, name: string) => {
    // Without sorting, a plain click selects the column; with it, Ctrl/Cmd+click does.
    if (event.metaKey || event.ctrlKey || event.shiftKey || !props.onSort) {
      props.onSelectColumn(col, event.shiftKey);
    } else {
      props.onSort(name);
    }
  };
  const hint = props.onSort ? `Click to sort · ${mod}click to select the column` : 'Click to select the column';
  return (
    <div className="grid-header" style={{ gridTemplateColumns: props.template }} role="row">
      <div className="cell rownum corner" title={`Select all (${mod}A)`} onClick={props.onSelectAll} />
      {columns.map((name, i) => {
        const sorted = props.sort?.column === name;
        const inRange = range !== null && i >= range.left && i <= range.right;
        const type = props.types?.[i];
        return (
          <div
            key={`${name}-${i}`}
            className={`cell header${inRange ? ' in-range' : ''}`}
            role="columnheader"
            onContextMenu={() => props.onColumnContextMenu(i)}
          >
            <button className="header-label" title={`${name}${type ? ` (${type})` : ''}\n${hint}`} onClick={(e) => click(e, i, name)}>
              {name}
              {sorted ? (props.sort?.descending ? ' ▼' : ' ▲') : ''}
              {type && <span className="header-type">{shortTypeName(type)}</span>}
            </button>
            <span className="resizer" onMouseDown={(e) => props.onResizeStart(i, e.clientX)} />
          </div>
        );
      })}
    </div>
  );
}
