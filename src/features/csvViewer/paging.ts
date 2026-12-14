/** Runs a query on a CSV file and cuts out the page to show. */
import type { CsvPage, CsvQuery } from '../../shared/csvViewerProtocol';
import type { CsvDocument } from './document';
import { MAX_SORT_ROWS, type RowOrder, searchRows, sortRows } from './rowOrder';

const MAX_PAGE_ROWS = 5000;
const MIN_PAGE_ROWS = 100;
/** Cells sent to the page at once. */
const MAX_PAGE_CELLS = 200_000;
/** Longer cells would make the page slow; the end says what is missing. */
export const MAX_CELL_LENGTH = 50_000;

/** Most files fit on one page; wide ones get fewer rows per page. */
export function pageSize(columns: number): number {
  return Math.max(MIN_PAGE_ROWS, Math.min(MAX_PAGE_ROWS, Math.floor(MAX_PAGE_CELLS / Math.max(1, columns))));
}

/** A problem to tell the user about, rather than a defect. */
export class CsvQueryError extends Error {}

function shownCell(cell: string | undefined): string {
  if (cell === undefined) return '';
  if (cell.length <= MAX_CELL_LENGTH) return cell;
  return `${cell.slice(0, MAX_CELL_LENGTH)}… (${(cell.length - MAX_CELL_LENGTH).toLocaleString('en-US')} more characters)`;
}

/** Rows found by the last query, so that turning pages does not search and sort again. */
export class CsvRows {
  private order: { readonly search: string; readonly sort: CsvQuery['sort']; readonly rows: RowOrder } = { search: '', sort: null, rows: null };

  constructor(readonly document: CsvDocument) {}

  /** Undefined when cancelled. An offset past the end gives the last page. */
  async page(query: CsvQuery, cancelled: () => boolean): Promise<CsvPage | undefined> {
    const { document } = this;
    if (!(await this.arrange(query, cancelled))) return undefined;
    const { rows } = this.order;
    const total = rows?.length ?? document.rowCount;
    const size = pageSize(document.columns.length);
    const lastPage = total === 0 ? 0 : Math.floor((total - 1) / size) * size;
    const offset = Math.min(query.offset, lastPage);
    const shown = Array.from({ length: Math.min(size, total - offset) }, (_, i) => (rows ? rows[offset + i] : offset + i));
    return {
      query: { ...query, offset },
      rows: shown.map((row) => {
        const cells = document.cells(row);
        return document.columns.map((_, column) => shownCell(cells[column]));
      }),
      numbers: shown.map((row) => row + 1),
      total,
      pageSize: size,
    };
  }

  private async arrange({ search, sort }: CsvQuery, cancelled: () => boolean): Promise<boolean> {
    const { order } = this;
    if (order.search === search && order.sort?.column === sort?.column && order.sort?.descending === sort?.descending) return true;
    const found = await searchRows(this.document, search, cancelled);
    if (found === undefined) return false;
    const count = found?.length ?? this.document.rowCount;
    if (sort && count > MAX_SORT_ROWS) {
      throw new CsvQueryError(`Sorting works for up to ${MAX_SORT_ROWS.toLocaleString('en-US')} rows, and there are ${count.toLocaleString('en-US')} here. Search first to show fewer rows, or sort with SQL: Query with DuckDB.`);
    }
    const rows = sort ? await sortRows(this.document, found, sort.column, sort.descending, cancelled) : found;
    if (rows === undefined) return false;
    this.order = { search, sort, rows };
    return true;
  }
}
