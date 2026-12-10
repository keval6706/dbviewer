import type { CSSProperties, KeyboardEvent } from 'react';
import { useMemo } from 'react';
import type { CellValue } from '../../../src/shared/types';
import { transposePage } from './format';

export interface TransposedViewProps {
  readonly columns: readonly string[];
  readonly rows: readonly { readonly key: string; readonly cells: readonly CellValue[]; readonly state?: 'deleted' | 'inserted' }[];
  readonly rowNumberOffset: number;
  readonly selectedRow: number | null;
  readonly onSelectRow: (index: number) => void;
  readonly onInspect: (index: number) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

const CELL: CSSProperties = {
  padding: '2px 8px',
  borderBottom: '1px solid var(--vscode-editorGroup-border, rgba(128,128,128,0.25))',
  borderRight: '1px solid var(--vscode-editorGroup-border, rgba(128,128,128,0.25))',
  maxWidth: 260,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  height: 26,
};
const STICKY: CSSProperties = {
  ...CELL,
  position: 'sticky',
  left: 0,
  zIndex: 1,
  fontWeight: 600,
  background: 'var(--vscode-editor-background)',
};
const HEADER: CSSProperties = {
  ...CELL,
  position: 'sticky',
  top: 0,
  zIndex: 2,
  cursor: 'pointer',
  textAlign: 'left',
  background: 'var(--vscode-editorGroupHeader-tabsBackground, var(--vscode-editor-background))',
};

function headerStyle(selected: boolean): CSSProperties {
  return selected ? { ...HEADER, background: 'var(--vscode-list-inactiveSelectionBackground)' } : HEADER;
}

function valueStyle(value: CellValue, selected: boolean, deleted: boolean): CSSProperties {
  return {
    ...CELL,
    opacity: value === null || deleted ? 0.55 : 1,
    fontStyle: value === null ? 'italic' : undefined,
    textDecoration: deleted ? 'line-through' : undefined,
    background: selected ? 'var(--vscode-list-inactiveSelectionBackground)' : undefined,
  };
}

/** Read-only view of the current page with rows as columns; the first column holds the field names. */
export function TransposedView({ columns, rows, rowNumberOffset, selectedRow, onSelectRow, onInspect, onKeyDown }: TransposedViewProps) {
  const lines = useMemo(() => transposePage(columns, rows.map((r) => r.cells)), [columns, rows]);
  return (
    <div className="grid-scroll" tabIndex={0} onKeyDown={onKeyDown} style={{ outline: 'none' }} aria-label="Transposed rows (read-only)">
      <table style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
        <thead>
          <tr>
            <th style={{ ...HEADER, left: 0, zIndex: 3, cursor: 'default' }}>Field</th>
            {rows.map((row, i) => (
              <th
                key={row.key}
                style={headerStyle(selectedRow === i)}
                title="Click to select, double-click to inspect"
                onClick={() => onSelectRow(i)}
                onDoubleClick={() => onInspect(i)}
              >
                {row.state === 'inserted' ? '+ new' : `#${rowNumberOffset + i + 1}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map(([name, ...values], f) => (
            <tr key={`${String(name)}-${f}`}>
              <td style={STICKY} title={String(name)}>
                {String(name)}
              </td>
              {values.map((value, i) => {
                const text = value === null ? 'NULL' : String(value);
                return (
                  <td key={rows[i].key} style={valueStyle(value, selectedRow === i, rows[i].state === 'deleted')} title={text} onClick={() => onSelectRow(i)}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
