import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  extractSection,
  findSentence,
  formatDate,
  listItems,
  pickListItems,
  resolveInternalHref,
  rewriteHref,
  slugify,
  splitChangelog,
  splitSections,
} from '../../scripts/siteContent.mjs';
import { createRenderer } from '../../scripts/siteMarkdown.mjs';

const DOC = [
  '# Title',
  '',
  'Intro.',
  '',
  '## Features',
  '',
  '- **Editor**: edits things.',
  '- **Grid**: shows rows,',
  '  across two lines.',
  '',
  'Loose paragraph.',
  '',
  '### Sub',
  'Sub body.',
  '',
  '```bash',
  '# not a heading',
  '```',
  '',
  '## Install',
  'Install body.',
].join('\n');

describe('extractSection', () => {
  it('returns the body up to the next heading of the same level, keeping subsections', () => {
    const body = extractSection(DOC, 'Features');
    expect(body).toMatch(/^- \*\*Editor\*\*/);
    expect(body).toContain('### Sub');
    expect(body).toContain('# not a heading');
    expect(body).not.toContain('Install body');
  });

  it('matches titles case-insensitively, by level, and returns null when missing', () => {
    expect(extractSection(DOC, 'install')).toBe('Install body.');
    expect(extractSection(DOC, 'Sub', 3)).toContain('Sub body.');
    expect(extractSection(DOC, 'Sub', 2)).toBeNull();
    expect(extractSection(DOC, 'Nope')).toBeNull();
  });

  it('ignores # lines inside fenced code', () => {
    const body = extractSection(DOC, 'Sub', 3) ?? '';
    expect(body).toContain('```bash');
    expect(body.trim().endsWith('```')).toBe(true);
  });
});

describe('splitSections', () => {
  it('separates the preamble from the sections of one level', () => {
    const { preamble, sections } = splitSections(extractSection(DOC, 'Features') ?? '', 3);
    expect(preamble).toContain('Loose paragraph.');
    expect(sections.map((s) => s.title)).toEqual(['Sub']);
  });
});

describe('listItems and pickListItems', () => {
  it('reads bold labels, keeps continuation lines and returns other blocks', () => {
    const { items, rest } = listItems(splitSections(extractSection(DOC, 'Features') ?? '', 3).preamble);
    expect(items.map((i) => i.label)).toEqual(['Editor', 'Grid']);
    expect(items[1].markdown).toContain('across two lines.');
    expect(rest).toEqual(['Loose paragraph.']);
  });

  it('picks items in the asked order and fails loudly for a missing label', () => {
    const features = extractSection(DOC, 'Features') ?? '';
    expect(pickListItems(features, ['Grid', 'Editor'])[1]).toBe('- **Editor**: edits things.');
    expect(() => pickListItems(features, ['Missing'])).toThrow(/Missing/);
  });
});

describe('findSentence', () => {
  it('returns one sentence of a paragraph with line breaks folded', () => {
    const text = 'First one. No account, no telemetry: it\nconnects directly. Last one.';
    expect(findSentence(text, 'telemetry')).toBe('No account, no telemetry: it connects directly.');
  });
});

describe('rewriteHref', () => {
  const options = {
    repoUrl: 'https://github.com/o/r',
    pages: { 'CHANGELOG.md': 'changelog/', 'README.md': '' },
    base: '../',
  };

  it('keeps absolute, mailto and fragment links', () => {
    expect(rewriteHref('https://example.com/x', options)).toBe('https://example.com/x');
    expect(rewriteHref('mailto:a@b.c', options)).toBe('mailto:a@b.c');
    expect(rewriteHref('#top', options)).toBe('#top');
  });

  it('drops unsafe schemes', () => {
    expect(rewriteHref('javascript:alert(1)', options)).toBeNull();
    expect(rewriteHref('data:text/html,x', options)).toBeNull();
  });

  it('maps repo files with a page to the site, keeping the fragment', () => {
    expect(rewriteHref('CHANGELOG.md', options)).toBe('../changelog/');
    expect(rewriteHref('./CHANGELOG.md#100', options)).toBe('../changelog/#100');
    expect(rewriteHref('README.md', options)).toBe('../');
    expect(rewriteHref('README.md', { ...options, base: '' })).toBe('./');
    expect(rewriteHref('site:limitations/', options)).toBe('../limitations/');
  });

  it('sends other repo paths to GitHub, resolving relative to the source file', () => {
    expect(rewriteHref('LICENSE', options)).toBe('https://github.com/o/r/blob/main/LICENSE');
    expect(rewriteHref('docs/RELEASING.md', options)).toBe('https://github.com/o/r/blob/main/docs/RELEASING.md');
    expect(rewriteHref('media/db/', options)).toBe('https://github.com/o/r/tree/main/media/db');
    expect(rewriteHref('../CHANGELOG.md', { ...options, fromDir: 'docs' })).toBe('../changelog/');
    expect(rewriteHref('../../etc/passwd', options)).toBeNull();
  });
});

describe('splitChangelog', () => {
  const changelog = [
    '# Changelog',
    '',
    'Notes about the format.',
    '',
    '## [Unreleased]',
    '',
    '## [1.1.0] - 2027-01-05',
    '### Added',
    '- New thing.',
    '',
    '## [1.0.0] - 2026-12-11',
    'First release.',
    '',
    '[Unreleased]: https://github.com/o/r/compare/v1.1.0...HEAD',
    '[1.0.0]: https://github.com/o/r/releases/tag/v1.0.0',
  ].join('\n');

  it('splits versions with dates and skips an empty Unreleased section', () => {
    const { intro, releases, links } = splitChangelog(changelog);
    expect(intro).toBe('Notes about the format.');
    expect(releases.map((r) => [r.version, r.date])).toEqual([
      ['1.1.0', '2027-01-05'],
      ['1.0.0', '2026-12-11'],
    ]);
    expect(releases[0].body).toContain('### Added');
    expect(releases[1].body).toBe('First release.');
    expect(links['1.0.0']).toBe('https://github.com/o/r/releases/tag/v1.0.0');
  });

  it('keeps Unreleased when it has entries', () => {
    const { releases } = splitChangelog(changelog.replace('## [Unreleased]\n', '## [Unreleased]\n- Pending.\n'));
    expect(releases[0]).toEqual({ version: 'Unreleased', date: null, body: '- Pending.' });
  });

  it('parses the real CHANGELOG.md', () => {
    const { releases } = splitChangelog(readFileSync('CHANGELOG.md', 'utf8'));
    expect(releases.length).toBeGreaterThan(0);
    expect(releases.every((r) => r.version.toLowerCase() === 'unreleased' || /^\d+\.\d+\.\d+/.test(r.version))).toBe(true);
  });
});

describe('resolveInternalHref', () => {
  it('resolves folder links to index.html relative to the page', () => {
    expect(resolveInternalHref('features/index.html', '../changelog/#1.0.0')).toEqual({
      file: 'changelog/index.html',
      fragment: '1.0.0',
    });
    expect(resolveInternalHref('features/index.html', '../')).toEqual({ file: 'index.html', fragment: '' });
    expect(resolveInternalHref('index.html', 'assets/icon.png')).toEqual({ file: 'assets/icon.png', fragment: '' });
    expect(resolveInternalHref('index.html', '/features/')).toEqual({ file: 'features/index.html', fragment: '' });
  });

  it('ignores external links, mailto and same-page fragments', () => {
    expect(resolveInternalHref('index.html', 'https://example.com')).toBeNull();
    expect(resolveInternalHref('index.html', 'mailto:a@b.c')).toBeNull();
    expect(resolveInternalHref('index.html', '#main')).toBeNull();
  });

  it('flags links that climb above the site root', () => {
    expect(resolveInternalHref('index.html', '../outside/')?.file).toBeNull();
  });
});

describe('small helpers', () => {
  it('slugifies headings', () => {
    expect(slugify('Expand `*` into **columns**')).toBe('expand-into-columns');
    expect(slugify('Café & Bar')).toBe('cafe-bar');
  });

  it('formats dates and escapes HTML', () => {
    expect(formatDate('2026-12-11')).toBe('11 December 2026');
    expect(formatDate('soon')).toBe('soon');
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('createRenderer', () => {
  const make = () => createRenderer({ repoUrl: 'https://github.com/o/r', pages: { 'SECURITY.md': 'security/' }, base: '../' });

  it('escapes raw HTML and drops unsafe links', () => {
    const html = make().render('<script>alert(1)</script>\n\nSee [x](javascript:alert(1)) and <b>bold</b>.');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });

  it('rewrites repo links, adds unique heading ids and wraps tables', () => {
    const md = make();
    const html = md.render('## Setup\n\n## Setup\n\n[policy](SECURITY.md)\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(html).toContain('<h2 id="setup">');
    expect(html).toContain('<h2 id="setup-2">');
    expect(html).toContain('href="../security/"');
    expect(html).toContain('<div class="table-wrap"');
    expect(md.heading(2, 'Setup', 'setup')).toContain('id="setup-3"');
    expect(md.headings().map((h) => h.id)).toEqual(['setup', 'setup-2', 'setup-3']);
  });
});
