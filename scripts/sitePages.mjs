// What each website page is made of: which parts of which repository docs, in what order.
// Every builder takes the loaded docs and a Markdown renderer and returns the page body.
// Text comes from the docs; the few sentences written here only frame it.

import {
  escapeHtml,
  extractSection,
  findParagraph,
  findSentence,
  formatDate,
  listItems,
  pickListItems,
  splitChangelog,
  splitSections,
} from './siteContent.mjs';

/** Repository files that have their own page, mapped to the page path. */
export const REPO_PAGES = {
  'README.md': '',
  'CHANGELOG.md': 'changelog/',
  'SECURITY.md': 'security/',
  'CONTRIBUTING.md': 'contributing/',
};

/** Site navigation, in order. */
export const NAV = [
  { path: 'features/', label: 'Features' },
  { path: 'docs/', label: 'Get started' },
  { path: 'changelog/', label: 'Changelog' },
  { path: 'limitations/', label: 'Limitations' },
  { path: 'security/', label: 'Security' },
  { path: 'contributing/', label: 'Contributing' },
];

/**
 * Feature groups. `items` are the bold labels of bullets in README's "## Features" list,
 * `sections` its `###` subsections. Bullets or subsections that no group names still
 * appear, in a final "More features" group or as groups of their own, so nothing is lost.
 */
const FEATURE_GROUPS = [
  {
    title: 'Browse your databases',
    items: ['Connections sidebar', 'Foreign key navigation'],
    sections: ['Explorer', 'Open SQLite files', 'DuckDB and data files', 'Schema'],
  },
  {
    title: 'Write and run SQL',
    items: [
      'Query editor',
      'SQL editor',
      'Autocomplete',
      'Results grid',
      'Large results and slow queries',
      'Manual transactions',
      'Query history and saved queries',
    ],
    sections: ['Query editor', 'SQL snippets'],
  },
  {
    title: 'View and edit data',
    items: ['Table editor', 'Table filters', 'Filter by value', 'Row actions', 'Grid columns', 'Typed grid', 'JSON', 'Export'],
    sections: ['Results and tables'],
  },
  {
    title: 'Manage the database',
    items: [],
    sections: ['Managing objects', 'Administration'],
  },
  {
    title: 'Connect safely',
    items: ['Connection form', 'SSH tunnels', 'TLS', 'Dropped connections', 'Production safety', 'Logs'],
    sections: ['Connections'],
    takesLooseParagraphs: true,
  },
];

function requireSection(markdown, title, depth, file) {
  const body = extractSection(markdown, title, depth);
  if (body === null) throw new Error(`${file} has no "${'#'.repeat(depth)} ${title}" section`);
  return body;
}

/** Splits README's Features section into the groups above. */
export function featureGroups(readme) {
  const features = requireSection(readme, 'Features', 2, 'README.md');
  const { preamble, sections } = splitSections(features, 3);
  const { items, rest } = listItems(preamble);
  const usedItems = new Set();
  const usedSections = new Set();

  const groups = FEATURE_GROUPS.map((group) => {
    const bullets = group.items.flatMap((label) => {
      const item = items.find((candidate) => candidate.label === label && !usedItems.has(candidate));
      if (!item) return [];
      usedItems.add(item);
      return [item.markdown];
    });
    const subsections = group.sections.flatMap((title) => {
      const section = sections.find((candidate) => candidate.title === title);
      if (!section) return [];
      usedSections.add(section);
      return [section];
    });
    const paragraphs = group.takesLooseParagraphs ? rest : [];
    return { title: group.title, bullets, paragraphs, subsections };
  });

  const leftover = items.filter((item) => !usedItems.has(item)).map((item) => item.markdown);
  if (leftover.length) groups.push({ title: 'More features', bullets: leftover, paragraphs: [], subsections: [] });
  for (const section of sections.filter((candidate) => !usedSections.has(candidate))) {
    groups.push({ title: section.title, bullets: [], paragraphs: [], subsections: [{ title: '', body: section.body }] });
  }
  return groups.filter((group) => group.bullets.length || group.paragraphs.length || group.subsections.length);
}

function renderFeatures(docs, md) {
  const parts = featureGroups(docs.readme).map((group) => {
    const bullets = group.bullets.length ? md.render(group.bullets.join('\n')) : '';
    const paragraphs = group.paragraphs.map((text) => md.render(text)).join('');
    const subsections = group.subsections
      .map(({ title, body }) => (title ? md.render(`### ${title}\n\n${body}`) : md.render(body)))
      .join('');
    return `<section class="group">${md.heading(2, escapeHtml(group.title), slugifyTitle(group.title))}${bullets}${paragraphs}${subsections}</section>`;
  });
  return parts.join('\n');
}

function slugifyTitle(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function section(md, title, markdownParts) {
  const body = markdownParts.map((part) => md.render(part)).join('');
  return `<section>${md.heading(2, escapeHtml(title), slugifyTitle(title))}${body}</section>`;
}

function renderDocs(docs, md) {
  const features = requireSection(docs.readme, 'Features', 2, 'README.md');
  const extensionId = `${docs.pkg.publisher}.${docs.pkg.name}`;
  const marketplace = `https://marketplace.visualstudio.com/items?itemName=${extensionId}`;
  const install = requireSection(docs.readme, 'Install', 2, 'README.md');
  const installById = `<p>Or install it from a terminal with the extension ID:</p>
<div class="command"><code id="install-cmd">code --install-extension ${escapeHtml(extensionId)}</code><button type="button" class="copy" data-copy="install-cmd">Copy</button></div>
<p>The extension is listed on the <a href="${escapeHtml(marketplace)}">Visual Studio Marketplace</a>, and every version's <code>.vsix</code> is attached to its <a href="${escapeHtml(docs.repoUrl)}/releases">GitHub release</a>.</p>`;

  return [
    `<section>${md.heading(2, 'Install', 'install')}${md.render(install)}${installById}</section>`,
    section(md, 'Connect to a database', [
      pickListItems(features, ['Connection form', 'SSH tunnels', 'TLS', 'Dropped connections']).join('\n'),
      requireSection(features, 'Connections', 3, 'README.md'),
      findParagraph(features, 'SecretStorage'),
    ]),
    section(md, 'Run queries', [
      pickListItems(features, ['Query editor', 'SQL editor', 'Results grid', 'Large results and slow queries', 'Autocomplete']).join('\n'),
    ]),
    section(md, 'Work safely with production data', [
      pickListItems(features, ['Production safety', 'Manual transactions']).join('\n'),
    ]),
    section(md, 'Settings', [requireSection(docs.readme, 'Settings', 2, 'README.md')]),
    section(md, 'Troubleshooting', [
      pickListItems(features, ['Logs']).join('\n'),
      `Something not working as described? Check the [known limitations](site:limitations/) or [open an issue](${docs.repoUrl}/issues).`,
    ]),
  ].join('\n');
}

function renderChangelog(docs, md) {
  const { intro, releases, links } = splitChangelog(docs.changelog);
  const definitions = Object.entries(links)
    .map(([label, url]) => `[${label}]: ${url}`)
    .join('\n');
  const parts = releases.map((release) => {
    const unreleased = release.version.toLowerCase() === 'unreleased';
    const tagUrl = `${docs.repoUrl}/releases/tag/v${release.version}`;
    const meta = unreleased
      ? '<p class="release-meta">Changes not in a release yet.</p>'
      : `<p class="release-meta">${release.date ? `Released ${escapeHtml(formatDate(release.date))}. ` : ''}<a href="${escapeHtml(tagUrl)}">Release ${escapeHtml(release.version)} on GitHub</a></p>`;
    const title = unreleased ? 'Unreleased' : `Version ${escapeHtml(release.version)}`;
    const heading = md.heading(2, title, unreleased ? 'unreleased' : release.version);
    return `<section class="release">${heading}${meta}${md.render(`${release.body}\n\n${definitions}`, { headingShift: 0 })}</section>`;
  });
  return `${md.render(intro)}\n${parts.join('\n')}`;
}

function renderLimitations(docs, md) {
  const limits = requireSection(docs.readme, 'Known limits', 2, 'README.md');
  const intro = `These are the known limits of Data Studio today, taken from the project README. If you hit something that is not listed here, please [open an issue](${docs.repoUrl}/issues) with the database and version, what you did and what happened. For security problems, follow the [security policy](SECURITY.md) instead.`;
  return `${md.render(intro)}${md.render(limits)}`;
}

function renderSecurity(docs, md) {
  const policy = splitSections(docs.security.replace(/^#\s+.*\n/, ''), 2);
  const features = requireSection(docs.readme, 'Features', 2, 'README.md');
  const connections = requireSection(features, 'Connections', 3, 'README.md');
  // SECURITY.md's opening lines say the same as the Privacy section, so start with that section.
  return [
    section(md, 'Privacy', [
      findSentence(docs.readme, 'no telemetry'),
      findParagraph(features, 'SecretStorage'),
      [
        ...pickListItems(features, ['Logs', 'SSH tunnels', 'TLS']),
        ...pickListItems(connections, ['Find Connections in Workspace', 'Export Connections…']),
      ].join('\n'),
    ]),
    ...policy.sections.map(({ title, body }) => section(md, title, [body])),
  ].join('\n');
}

function renderContributing(docs, md) {
  const body = docs.contributing.replace(/^#\s+.*\n/, '');
  const layout = extractSection(docs.readme, 'Layout', 3);
  const conduct = `Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).`;
  return [
    md.render(body),
    layout ? section(md, 'Project layout', [layout]) : '',
    section(md, 'Code of conduct', [conduct]),
  ].join('\n');
}

/** Every generated page: output path, metadata, source files and body builder. */
export const PAGES = [
  {
    path: 'features/',
    title: 'Features',
    lede: 'Everything Data Studio can do with PostgreSQL, MySQL/MariaDB, SQLite, DuckDB and Parquet files, from the connections tree to backups.',
    description: 'All features of Data Studio, the free VS Code database client: query editor, table editor, ER diagrams, import, export, compare, monitoring and more.',
    sources: ['README.md'],
    toc: true,
    build: renderFeatures,
  },
  {
    path: 'docs/',
    title: 'Get started',
    lede: 'Install Data Studio, connect to your first database and run a query.',
    description: 'Install Data Studio in VS Code, connect to PostgreSQL, MySQL/MariaDB, SQLite or DuckDB, run queries and configure the settings.',
    sources: ['README.md', 'package.json'],
    toc: true,
    build: renderDocs,
  },
  {
    path: 'changelog/',
    title: 'Changelog',
    lede: 'What changed in each release of Data Studio.',
    description: 'Release notes for every version of Data Studio, the free database client for VS Code.',
    sources: ['CHANGELOG.md'],
    toc: true,
    build: renderChangelog,
  },
  {
    path: 'limitations/',
    title: 'Known limitations',
    lede: 'What Data Studio does not do yet, or does with caveats.',
    description: 'Known limitations of Data Studio for SQLite, DuckDB, MySQL and PostgreSQL, and how to report a problem.',
    sources: ['README.md'],
    toc: false,
    build: renderLimitations,
  },
  {
    path: 'security/',
    title: 'Security and privacy',
    lede: 'Your data stays between your machine and your databases.',
    description: 'How Data Studio handles passwords, telemetry and connections, and how to report a security issue privately.',
    sources: ['SECURITY.md', 'README.md'],
    toc: false,
    build: renderSecurity,
  },
  {
    path: 'contributing/',
    title: 'Contributing',
    lede: 'Data Studio is free and open source. Bug reports, ideas and pull requests are welcome.',
    description: 'How to build, test and contribute to Data Studio, the open-source database client for VS Code.',
    sources: ['CONTRIBUTING.md', 'README.md', 'CODE_OF_CONDUCT.md'],
    toc: false,
    build: renderContributing,
  },
];

/** The newest release in the changelog, or null when there is none. */
export function latestRelease(changelog) {
  return splitChangelog(changelog).releases.find((release) => release.version.toLowerCase() !== 'unreleased') ?? null;
}
