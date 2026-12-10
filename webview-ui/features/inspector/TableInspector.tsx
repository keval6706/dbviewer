import { notifications } from '@mantine/notifications';
import { useEffect, useRef, useState } from 'react';
import type { HostMessage, ReferencingKey, TablePage } from '../../../src/shared/protocol';
import type { CellValue } from '../../../src/shared/types';
import { post } from '../../vscode';
import { ReferencedBy, type ReferenceCount } from './ReferencedBy';
import { RowInspector } from './RowInspector';

export interface TableInspectorProps {
  readonly page: TablePage;
  /** Rows as the grid shows them (pending edits applied, new rows appended). */
  readonly rows: readonly { readonly cells: readonly CellValue[] }[];
  readonly index: number;
  readonly onNavigate: (index: number) => void;
  readonly onClose: () => void;
}

interface ReferenceState {
  readonly keys: readonly ReferencingKey[] | null;
  readonly error: string | null;
  readonly counts: Readonly<Record<string, ReferenceCount>>;
}

/** "Referenced by" data for the inspector; listens for its own host messages. */
function useReferences(rowIdentity: unknown) {
  const [state, setState] = useState<ReferenceState>({ keys: null, error: null, counts: {} });
  const nextRequest = useRef(1);

  useEffect(() => {
    const listener = (event: MessageEvent<HostMessage>) => {
      const message = event.data;
      if (message.type === 'referencedBy') {
        setState((s) => ({ ...s, keys: message.keys, error: message.error }));
      } else if (message.type === 'referenceCount') {
        setState((s) => {
          const current = s.counts[message.keyId];
          // Answers for another row (or an older request) are dropped.
          if (current?.status !== 'loading' || current.requestId !== message.requestId) return s;
          const next: ReferenceCount =
            message.count === null ? { status: 'error', error: message.error ?? 'Counting failed.' } : { status: 'done', count: message.count };
          return { ...s, counts: { ...s.counts, [message.keyId]: next } };
        });
      }
    };
    window.addEventListener('message', listener);
    post({ type: 'loadReferencedBy' });
    return () => window.removeEventListener('message', listener);
  }, []);

  // Counts belong to one row; start over when the inspected row changes.
  useEffect(() => setState((s) => ({ ...s, counts: {} })), [rowIdentity]);

  const count = (key: ReferencingKey, values: readonly CellValue[]) => {
    const requestId = nextRequest.current++;
    setState((s) => ({ ...s, counts: { ...s.counts, [key.id]: { status: 'loading', requestId } } }));
    post({ type: 'countReferences', requestId, keyId: key.id, values });
  };
  return { state, count };
}

/** Values of the loaded (unedited) row for the key's referenced columns, or null when unavailable. */
function keyValues(page: TablePage, index: number, key: ReferencingKey): CellValue[] | null {
  const original = page.result.rows[index];
  if (!original) return null;
  const positions = key.refColumns.map((c) => page.result.columns.indexOf(c));
  return positions.some((p) => p < 0) ? null : positions.map((p) => original[p] ?? null);
}

/** Row inspector for the table view, with "Referenced by" for saved rows. */
export function TableInspector({ page, rows, index, onNavigate, onClose }: TableInspectorProps) {
  const loadedRows = page.result.rows.length;
  const row = rows[index];
  const { state, count } = useReferences(index < loadedRows ? page.result.rows[index] : null);
  if (!row) return null;

  const withValues = (key: ReferencingKey, action: (values: CellValue[]) => void) => {
    const values = keyValues(page, index, key);
    if (!values) {
      notifications.show({ color: 'yellow', message: `This page does not include ${key.refColumns.join(', ')}, so ${key.table} cannot be matched.` });
    } else if (values.some((v) => v === null)) {
      notifications.show({ color: 'blue', message: 'This row has a NULL key, so no rows can reference it.' });
    } else {
      action(values);
    }
  };

  const title = page.table.schema === 'main' ? page.table.name : `${page.table.schema}.${page.table.name}`;
  return (
    <RowInspector
      columns={page.result.columns}
      columnInfo={page.columns}
      row={row.cells}
      onClose={onClose}
      title={title}
      position={{ index: page.offset + index, total: Math.max(page.total ?? 0, page.offset + rows.length) }}
      onPrevious={index > 0 ? () => onNavigate(index - 1) : undefined}
      onNext={index < rows.length - 1 ? () => onNavigate(index + 1) : undefined}
      insertTarget={{ dialect: page.dialect, table: page.table }}
    >
      <ReferencedBy
        keys={state.keys}
        error={state.error}
        counts={state.counts}
        unavailable={index >= loadedRows ? 'Save this new row first to see what references it.' : undefined}
        onCount={(key) => withValues(key, (values) => count(key, values))}
        onOpen={(key) => withValues(key, (values) => post({ type: 'openReferences', keyId: key.id, values }))}
      />
    </RowInspector>
  );
}
