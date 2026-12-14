import { describe, expect, it } from 'vitest';
import { CsvDocument } from '../../src/features/csvViewer/document';
import { readText } from '../../src/features/csvViewer/encoding';
import { readOptions, readQuery } from '../../src/features/csvViewer/messages';
import { CsvRows, MAX_CELL_LENGTH, pageSize } from '../../src/features/csvViewer/paging';
import type { CsvQuery } from '../../src/shared/csvViewerProtocol';

const never = () => false;
const ALL: CsvQuery = { offset: 0, search: '', sort: null };

async function rowsOf(content: string): Promise<CsvRows> {
  const document = await CsvDocument.open(readText(Buffer.from(content)), { hasHeader: true, delimiter: 'auto' }, { cancelled: never });
  if (!document) throw new Error('cancelled');
  return new CsvRows(document);
}

describe('pages of a CSV file', () => {
  it('hold fewer rows when the file is wide', () => {
    expect([pageSize(0), pageSize(5), pageSize(100), pageSize(500)]).toEqual([5000, 5000, 2000, 400]);
  });

  it('are cut from the rows in file order', async () => {
    const rows = await rowsOf(`n\n${Array.from({ length: 12_345 }, (_, i) => i + 1).join('\n')}\n`);
    const second = await rows.page({ ...ALL, offset: 5000 }, never);
    expect([second?.rows[0], second?.numbers[0], second?.rows.length, second?.total]).toEqual([['5001'], 5001, 5000, 12_345]);
    const past = await rows.page({ ...ALL, offset: 99_999_999 }, never);
    expect([past?.query.offset, past?.rows.length]).toEqual([10_000, 2345]);
  });

  it('keep the row numbers of the file when searching and sorting', async () => {
    const rows = await rowsOf('name,n\nAnn,3\nBob,1\nAnna,2\n');
    const page = await rows.page({ offset: 0, search: 'ann', sort: { column: 1, descending: false } }, never);
    expect([page?.rows, page?.numbers, page?.total]).toEqual([[['Anna', '2'], ['Ann', '3']], [3, 1], 2]);
    expect((await rows.page(ALL, never))?.numbers).toEqual([1, 2, 3]);
    expect((await rows.page({ ...ALL, search: 'zzz' }, never))?.rows).toEqual([]);
  });

  it('fill in missing cells and shorten huge ones', async () => {
    const rows = await rowsOf(`a,b\n1\n${'x'.repeat(MAX_CELL_LENGTH + 1500)},2\n`);
    const page = await rows.page(ALL, never);
    expect(page?.rows[0]).toEqual(['1', '']);
    expect(page?.rows[1][0].endsWith('x… (1,500 more characters)')).toBe(true);
  });

  it('refuse to sort too many rows, but not a search that finds few of them', async () => {
    const rows = await rowsOf(`n\n${'1\n'.repeat(1_000_001)}needle\n`);
    const sort = { column: 0, descending: true };
    await expect(rows.page({ ...ALL, sort }, never)).rejects.toThrow(/up to 1,000,000 rows, and there are 1,000,002/);
    expect((await rows.page({ ...ALL, search: 'needle', sort }, never))?.total).toBe(1);
  });
});

describe('messages from the page', () => {
  it('are checked', () => {
    const good = { offset: 5, search: 'x', sort: { column: 1, descending: true } };
    expect(readQuery(good, 2)).toEqual(good);
    expect(readQuery({ ...good, sort: null, extra: 1 }, 2)).toEqual({ offset: 5, search: 'x', sort: null });
    for (const bad of [null, 'x', {}, { ...good, offset: -1 }, { ...good, offset: 1.5 }, { ...good, search: 3 }, { ...good, search: 'x'.repeat(1001) }, { ...good, sort: { column: 2, descending: true } }, { ...good, sort: {} }]) {
      expect(readQuery(bad, 2)).toBeUndefined();
    }
    expect(readOptions({ hasHeader: false, delimiter: ';' })).toEqual({ hasHeader: false, delimiter: ';' });
    for (const bad of [undefined, { hasHeader: 1, delimiter: ',' }, { hasHeader: true, delimiter: 'ab' }]) expect(readOptions(bad)).toBeUndefined();
  });
});
