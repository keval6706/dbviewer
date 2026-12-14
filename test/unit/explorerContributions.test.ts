import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSV_EXTENSIONS } from '../../src/shared/csvViewerProtocol';
import { DUCKDB_DATA_EXTENSIONS } from '../../src/shared/duckdbFiles';
import { RELATION_CONTEXT_VALUES, relationContextValue } from '../../src/tree/contextValues';
import { evaluateWhen } from './helpers/whenClause';

const root = join(__dirname, '..', '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  contributes: {
    snippets: { language: string; path: string }[];
    customEditors: { viewType: string; priority: unknown; selector: { filenamePattern: string }[] }[];
    menus: Record<string, { command: string; when?: string }[]>;
    configuration: { properties: Record<string, { default: unknown }> };
  };
};
const itemMenus = pkg.contributes.menus['view/item/context'];
const whenOf = (command: string): string[] => itemMenus.filter((m) => m.command === command).map((m) => m.when ?? '');
/** Whether any context-menu entry of the command shows on a Connections tree item with this contextValue. */
const shownOn = (command: string, viewItem: string): boolean =>
  whenOf(command).some((when) => evaluateWhen(when, { view: 'dataStudio.connections', viewItem }));

describe('SQL snippets', () => {
  const contribution = pkg.contributes.snippets.find((s) => s.language === 'sql');
  const snippets = JSON.parse(readFileSync(join(root, contribution?.path ?? 'missing'), 'utf8')) as Record<string, { prefix: string; body: string[] }>;

  it('are contributed for sql and packaged', () => {
    expect(contribution).toBeDefined();
    expect(readFileSync(join(root, '.vscodeignore'), 'utf8')).toMatch(/^!snippets\/\*\*$/m);
  });

  it('cover the documented prefixes, each with tab stops', () => {
    const prefixes = Object.values(snippets).map((s) => s.prefix);
    for (const prefix of ['sel', 'selc', 'ins', 'upd', 'del', 'joi', 'lj', 'cte', 'ct', 'ix', 'exp', 'grp', 'case', 'txn']) {
      expect(prefixes).toContain(prefix);
    }
    for (const snippet of Object.values(snippets)) {
      expect(snippet.body.join('\n')).toMatch(/\$\{?\d/);
    }
  });

  it('never offer UPDATE or DELETE without a WHERE placeholder', () => {
    for (const prefix of ['upd', 'del']) {
      const snippet = Object.values(snippets).find((s) => s.prefix === prefix);
      expect(snippet?.body.join('\n')).toMatch(/WHERE \$\{\d+:/);
    }
  });
});

describe('files in the Explorer', () => {
  const editors = pkg.contributes.customEditors;
  const patterns = (viewType: string) => editors.find((e) => e.viewType === viewType)?.selector.map((s) => s.filenamePattern);

  it('open Parquet, DuckDB and CSV files in their own editor, and leave JSON alone', () => {
    expect(patterns('dataStudio.duckdbFile')).toEqual(['*.parquet', '*.duckdb', '*.ddb']);
    expect(patterns('dataStudio.sqliteFile')).toContain('*.db');
    const all = editors.flatMap((e) => e.selector.map((s) => s.filenamePattern));
    expect(new Set(all).size).toBe(all.length);
    expect(patterns('dataStudio.csvViewer')).toEqual(CSV_EXTENSIONS.map((e) => `*.${e}`));
    expect(all.filter((p) => /json/.test(p))).toEqual([]);
  });

  it('keep the text editor for changes in Git: only the plain priority, which VS Code does not use for diffs', () => {
    for (const editor of editors) expect(editor.priority, editor.viewType).toBe('default');
  });

  it('offer the CSV viewer from the text editor of a CSV file only', () => {
    const when = pkg.contributes.menus['editor/title'].find((m) => m.command === 'dataStudio.openCsvViewer')?.when ?? '';
    const text = 'workbench.editors.files.textFileEditor';
    for (const extension of CSV_EXTENSIONS) expect(evaluateWhen(when, { resourceExtname: `.${extension}`, activeEditor: text }), extension).toBe(true);
    expect(evaluateWhen(when, { resourceExtname: '.csv', activeEditor: 'WebviewEditor' })).toBe(false);
    expect(evaluateWhen(when, { resourceExtname: '.sql', activeEditor: text })).toBe(false);
  });

  it('offer Query with DuckDB on local data files only', () => {
    const when = pkg.contributes.menus['explorer/context'].find((m) => m.command === 'dataStudio.queryWithDuckDB')?.when ?? '';
    const shown = (resourceExtname: string, resourceScheme = 'file'): boolean => evaluateWhen(when, { resourceScheme, resourceExtname });
    for (const extension of DUCKDB_DATA_EXTENSIONS) expect(shown(`.${extension}`), extension).toBe(true);
    expect(shown('.PARQUET')).toBe(true);
    expect([shown('.sql'), shown('.db'), shown('.duckdb'), shown('.parquet', 'git')]).toEqual([false, false, false, false]);
  });
});

describe('explorer menus', () => {
  it('offer Add to Favorites only on relations that are not favorites, and Remove only on favorites', () => {
    for (const value of RELATION_CONTEXT_VALUES) {
      const favorite = value.endsWith('.favorite');
      expect(shownOn('dataStudio.addFavorite', value)).toBe(!favorite);
      expect(shownOn('dataStudio.removeFavorite', value)).toBe(favorite);
    }
  });

  it('give every relation kind its own contextValue', () => {
    expect(relationContextValue('table', false)).toBe('table');
    expect(relationContextValue('table', true)).toBe('table.favorite');
    expect(relationContextValue('view', false)).toBe('table.view');
    expect(relationContextValue('materializedView', true)).toBe('table.matview.favorite');
    expect(relationContextValue('foreignTable', false)).toBe('table.foreign');
    expect(new Set(RELATION_CONTEXT_VALUES).size).toBe(10);
    expect(relationContextValue('table', true, 'duckdb')).toBe('table.duckdb.favorite');
    expect(relationContextValue('view', false, 'duckdb')).toBe('table.view');
  });

  const GENERIC = [
    'dataStudio.newQuery',
    'dataStudio.selectTop',
    'dataStudio.openTable',
    'dataStudio.showCreateStatement',
    'dataStudio.compareData',
    'dataStudio.copyName',
    'dataStudio.renameObject',
    'dataStudio.dropObject',
  ];
  const TABLE_ONLY = ['dataStudio.duplicateTable', 'dataStudio.truncateTable', 'dataStudio.addColumn', 'dataStudio.createIndex'];

  it.each(RELATION_CONTEXT_VALUES)('shows the right actions on %s', (value) => {
    const isTable = /^table(\.duckdb)?(\.favorite)?$/.test(value);
    const isMatview = value.startsWith('table.matview');
    for (const command of GENERIC) {
      expect(shownOn(command, value), `${command} on ${value}`).toBe(true);
    }
    for (const command of TABLE_ONLY) {
      expect(shownOn(command, value), `${command} on ${value}`).toBe(isTable);
    }
    // DuckDB reads files itself; Import Data is not available there.
    expect(shownOn('dataStudio.importData', value), `Import Data on ${value}`).toBe(/^table(\.favorite)?$/.test(value));
    expect(shownOn('dataStudio.refreshMaterializedView', value)).toBe(isMatview);
    // Edit Definition rewrites views and routines; tables and foreign tables have no such script.
    const isViewLike = /^table\.(view|matview)(\.favorite)?$/.test(value);
    expect(shownOn('dataStudio.editDefinition', value), `Edit Definition on ${value}`).toBe(isViewLike);
  });

  it('offer Edit Definition on routines but not on other objects', () => {
    expect(shownOn('dataStudio.editDefinition', 'object.routine')).toBe(true);
    expect(shownOn('dataStudio.editDefinition', 'object.routine.withDefinition')).toBe(true);
    for (const value of ['object.index', 'object.trigger', 'object.sequence', 'object.column', 'object.constraint']) {
      expect(shownOn('dataStudio.editDefinition', value), `Edit Definition on ${value}`).toBe(false);
    }
  });

  it('keep relation actions off other tree items', () => {
    for (const command of [...TABLE_ONLY, 'dataStudio.importData', 'dataStudio.refreshMaterializedView', 'dataStudio.addFavorite', 'dataStudio.openTable']) {
      for (const value of ['tablex', 'tables', 'connection.connected', 'schema', 'folder']) {
        expect(shownOn(command, value), `${command} on ${value}`).toBe(false);
      }
    }
  });

  it('keep every table action on favorite tables too', () => {
    const exact = itemMenus.filter((m) => /viewItem == table(\)|\s|$)/.test(m.when ?? ''));
    expect(exact).toEqual([]);
    for (const menu of itemMenus) {
      for (const kind of ['table', 'table.view', 'table.matview', 'table.foreign', 'table.duckdb']) {
        if (menu.command === 'dataStudio.addFavorite' || menu.command === 'dataStudio.removeFavorite') continue;
        expect(shownOn(menu.command, kind), `${menu.command} on ${kind}`).toBe(shownOn(menu.command, `${kind}.favorite`));
      }
    }
  });

  it('offer Duplicate Connection on connections only, and Clear Recent on Recent folders', () => {
    expect(whenOf('dataStudio.duplicateConnection').every((w) => w.includes('viewItem =~ /^connection\\.(connected|disconnected)$/'))).toBe(true);
    expect(whenOf('dataStudio.clearRecentTables').every((w) => w.endsWith('viewItem == shortcuts.recent'))).toBe(true);
  });

  it('show recent tables by default', () => {
    expect(pkg.contributes.configuration.properties['dataStudio.explorer.showRecentTables'].default).toBe(true);
  });
});
