/**
 * Column layout of the table editor's grid, remembered per table by the extension host:
 * taken from the first loaded page, and saved back whenever it changes.
 */
import { useEffect, useRef, useState } from 'react';
import { EMPTY_COLUMN_LAYOUT, type ColumnLayout } from '../../../src/shared/columnLayout';
import type { TablePage } from '../../../src/shared/protocol';
import { post } from '../../vscode';

export interface TableColumnLayout {
  readonly layout: ColumnLayout;
  readonly setLayout: (layout: ColumnLayout) => void;
}

export function useTableColumnLayout(page: TablePage | null): TableColumnLayout {
  const [layout, setLocal] = useState<ColumnLayout>(EMPTY_COLUMN_LAYOUT);
  // Later pages carry the layout too, but this tab's own copy is newer: adopt the host's only once.
  const adopted = useRef(false);
  useEffect(() => {
    if (!page || adopted.current) return;
    adopted.current = true;
    if (page.columnLayout) setLocal(page.columnLayout);
  }, [page]);

  const setLayout = (next: ColumnLayout) => {
    setLocal(next);
    post({ type: 'saveColumnLayout', layout: next });
  };
  return { layout, setLayout };
}
