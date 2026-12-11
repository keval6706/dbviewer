/** Loaded page, pending edits and load/save status of the table editor, driven by host messages. */
import { notifications } from '@mantine/notifications';
import { useRef, useState } from 'react';
import type { HostMessage, TablePage, TableQuery } from '../../../src/shared/protocol';
import { EMPTY_EDITS, type PendingEdits } from '../../editState';
import { useHostMessages } from '../../vscode';

export type Preview = { readonly statements: readonly string[]; readonly error: string | null } | null;

/** After an auto-refresh the selected row stays selected if it still exists; any other load clears it. */
function keptSelection(keep: boolean, rowCount: number) {
  return (current: number | null): number | null => (keep && current !== null && current < rowCount ? current : null);
}

export function useTableState() {
  const [page, setPage] = useState<TablePage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<PendingEdits>(EMPTY_EDITS);
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  /** A query the host asked to show (e.g. a followed foreign key); applied through load(). */
  const [requestedQuery, setRequestedQuery] = useState<{ query: TableQuery } | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState(0);
  /** Set by auto-refresh so the reloaded page keeps the selected row. */
  const keepSelection = useRef(false);

  useHostMessages((message: HostMessage) => {
    switch (message.type) {
      case 'tablePage':
        setPage(message.page);
        setLoadError(null);
        setEdits(EMPTY_EDITS);
        setEditing(null);
        setSelected(keptSelection(keepSelection.current, message.page.result.rows.length));
        keepSelection.current = false;
        setLastLoadedAt(Date.now());
        setBusy(false);
        break;
      case 'tableError':
        keepSelection.current = false;
        setLoadError(message.error);
        setBusy(false);
        break;
      case 'savedFilters':
        // Only the saved list changed: keep the rows and any unsaved edits.
        setPage((p) => (p ? { ...p, savedFilters: message.filters } : p));
        break;
      case 'applyQuery':
        setRequestedQuery({ query: message.query });
        break;
      case 'editPreview':
        setPreview({ statements: message.statements, error: message.error });
        break;
      case 'editApplied':
        setSaving(false);
        if (message.ok) {
          setPreview(null);
          notifications.show({ color: 'teal', message: message.message, autoClose: 4000 });
        } else {
          setPreview((p) => ({ statements: p?.statements ?? [], error: message.message }));
        }
        break;
      default:
        break;
    }
  });

  return {
    page, loadError, setLoadError, edits, setEdits, editing, setEditing,
    selected, setSelected, preview, setPreview, busy, setBusy, saving, setSaving,
    requestedQuery, setRequestedQuery, lastLoadedAt, keepSelection,
  };
}
