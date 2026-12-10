import { Button } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import type { CellValue } from '../src/shared/types';
import { formatCell } from './Grid';

export interface CellEditorProps {
  readonly value: CellValue | undefined;
  readonly nullable: boolean;
  /** Called with the new value; `undefined` means "use the column default" (new rows only). */
  readonly onCommit: (text: string | null | undefined) => void;
  readonly onCancel: () => void;
  readonly allowDefault: boolean;
}

/** Inline text editor. Enter saves, Escape cancels, the NULL button stores SQL NULL. */
export function CellEditor({ value, nullable, onCommit, onCancel, allowDefault }: CellEditorProps) {
  const [text, setText] = useState(value === undefined || value === null ? '' : formatCell(value));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  return (
    <span className="cell-editor" onClick={(e) => e.stopPropagation()}>
      <input
        ref={input}
        value={text}
        aria-label="Cell value"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onCommit(text);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        onBlur={(e) => {
          // Keep editing when focus moves to this editor's own buttons.
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) {
            onCommit(text);
          }
        }}
      />
      {nullable && (
        <Button size="compact-xs" variant="default" title="Set to NULL" onMouseDown={(e) => e.preventDefault()} onClick={() => onCommit(null)}>
          NULL
        </Button>
      )}
      {allowDefault && (
        <Button size="compact-xs" variant="default" title="Use the column default" onMouseDown={(e) => e.preventDefault()} onClick={() => onCommit(undefined)}>
          DEFAULT
        </Button>
      )}
    </span>
  );
}
