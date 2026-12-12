// Builds the website into _site/: copies site/ and generates the content pages from the
// repository's docs (README, CHANGELOG, SECURITY, CONTRIBUTING), so they never go stale.
// Usage: node scripts/build-site.mjs   (SITE_URL overrides the published address)

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml, formatDate, resolveInternalHref } from './siteContent.mjs';
import { createRenderer } from './siteMarkdown.mjs';
import { latestRelease, NAV, PAGES, REPO_PAGES } from './sitePages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'site');
const OUT = join(ROOT, '_site');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const SITE_URL = withSlash(process.env.SITE_URL || pkg.homepage);
const SITE_PATH = new URL(SITE_URL).pathname;
const REPO_URL = pkg.repository.url.replace(/\.git$/, '');
const SITE_NAME = 'Data Studio';

function withSlash(url) {
  return url.endsWith('/') ? url : `${url}/`;
}

function read(file) {
  return readFileSync(join(ROOT, file), 'utf8');
}

/** Last commit date (YYYY-MM-DD) touching any of `files`; today when git can't tell. */
function lastModified(files) {
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...files], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  } catch (error) {
    console.warn(`git log failed for ${files.join(', ')}: ${error.message}`);
  }
  return new Date().toISOString().slice(0, 10);
}

function fill(template, values) {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
    if (!(key in values)) throw new Error(`Template value "${key}" is missing`);
    return values[key];
  });
}

function navHtml(base, currentPath) {
  const links = NAV.map(({ path, label }) => {
    const current = path === currentPath ? ' aria-current="page"' : '';
    return `<a href="${base}${path}"${current}>${escapeHtml(label)}</a>`;
  }).join('\n        ');
  return `<nav class="top" aria-label="Site">
      <a class="brand" href="${base || './'}"><img src="${base}assets/icon.png" alt="" width="32" height="32"><span>${SITE_NAME}</span></a>
      <div class="top-links">
        ${links}
        <a href="${REPO_URL}">GitHub</a>
      </div>
    </nav>`;
}

function footerHtml(base) {
  const pages = NAV.map(({ path, label }) => `<a href="${base}${path}">${escapeHtml(label)}</a>`).join('\n      ');
  return `<footer class="footer">
    <p>Data Studio is free software under the <a href="${REPO_URL}/blob/main/LICENSE">MIT license</a>.</p>
    <nav aria-label="Pages">
      ${pages}
    </nav>
    <nav aria-label="Project">
      <a href="${REPO_URL}">Source on GitHub</a>
      <a href="${REPO_URL}/issues">Report a problem</a>
      <a href="${REPO_URL}/releases">Releases</a>
    </nav>
    <p class="fine">PostgreSQL, MySQL, SQLite and DuckDB names and logos are trademarks of their owners.</p>
  </footer>`;
}

function tocHtml(headings) {
  const items = headings
    .filter((heading) => heading.level === 2)
    .map((heading) => `<li><a href="#${escapeHtml(heading.id)}">${stripAnchors(heading.html)}</a></li>`)
    .join('\n        ');
  return `<nav class="toc" aria-labelledby="toc-title">
      <h2 id="toc-title">On this page</h2>
      <ol>
        ${items}
      </ol>
    </nav>`;
}

/** Inline HTML without links, so a heading can be reused inside a TOC link. */
function stripAnchors(html) {
  return html.replace(/<\/?a\b[^>]*>/g, '');
}

function pageHtml(template, page, content, toc) {
  const base = page.path ? '../'.repeat(page.path.split('/').filter(Boolean).length) : '';
  const values = {
    title: escapeHtml(`${page.title}: ${SITE_NAME}`),
    description: escapeHtml(page.description),
    url: `${SITE_URL}${page.path}`,
    siteUrl: SITE_URL,
    robots: page.noindex ? '<meta name="robots" content="noindex">' : '',
    base: page.absolute ? SITE_PATH : base,
    nav: navHtml(page.absolute ? SITE_PATH : base, page.path),
    heading: escapeHtml(page.title),
    lede: escapeHtml(page.lede),
    pageClass: toc ? ' has-toc' : '',
    toc: toc ?? '',
    content,
    footer: footerHtml(page.absolute ? SITE_PATH : base),
  };
  return fill(template, values);
}

function releaseStrip(changelog) {
  const release = latestRelease(changelog);
  if (!release) return '';
  const date = release.date ? ` on ${escapeHtml(formatDate(release.date))}` : '';
  return `<section class="release-strip" aria-label="Latest release">
      <p>Version <strong>${escapeHtml(release.version)}</strong> was released${date}.
        <a href="changelog/#${escapeHtml(release.version)}">See what's new in ${escapeHtml(release.version)}</a></p>
    </section>`;
}

function buildHome(docs) {
  const html = read('site/index.html')
    .replace('<!-- site:nav -->', navHtml('', ''))
    .replace('<!-- site:footer -->', footerHtml(''))
    .replace('<!-- site:release -->', releaseStrip(docs.changelog))
    .replace(/"softwareVersion": "[^"]*"/, `"softwareVersion": "${pkg.version}"`);
  if (html.includes('<!-- site:')) throw new Error('site/index.html has a placeholder the build does not know');
  writeFileSync(join(OUT, 'index.html'), html);
}

function buildPages(docs, template) {
  for (const page of PAGES) {
    const md = createRenderer({ repoUrl: REPO_URL, pages: REPO_PAGES, base: '../' });
    const content = page.build(docs, md);
    const toc = page.toc ? tocHtml(md.headings()) : null;
    mkdirSync(join(OUT, page.path), { recursive: true });
    writeFileSync(join(OUT, page.path, 'index.html'), pageHtml(template, page, content, toc));
  }
}

function buildNotFound(template) {
  const page = {
    path: '404.html',
    title: 'Page not found',
    lede: 'The page you asked for does not exist, or it has moved.',
    description: 'This page of the Data Studio website does not exist.',
    noindex: true,
    absolute: true,
  };
  const links = NAV.map(({ path, label }) => `<li><a href="${SITE_PATH}${path}">${escapeHtml(label)}</a></li>`).join('\n');
  const content = `<p>Try the <a href="${SITE_PATH}">home page</a>, or one of these pages:</p>\n<ul>\n${links}\n</ul>`;
  writeFileSync(join(OUT, '404.html'), pageHtml(template, page, content, null).replace(`<link rel="canonical" href="${SITE_URL}404.html">\n`, ''));
}

function buildSitemap() {
  const entries = [
    { path: '', sources: ['site/index.html', 'CHANGELOG.md'] },
    ...PAGES.map((page) => ({ path: page.path, sources: page.sources })),
  ];
  const urls = entries
    .map(({ path, sources }) => `  <url>\n    <loc>${SITE_URL}${path}</loc>\n    <lastmod>${lastModified(sources)}</lastmod>\n  </url>`)
    .join('\n');
  writeFileSync(
    join(OUT, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
}

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
    .map((entry) => relative(OUT, join(entry.parentPath, entry.name)));
}

/** Fails the build when a page links to a file or #fragment that is not in _site/. */
function checkLinks() {
  const files = htmlFiles(OUT);
  const ids = new Map(files.map((file) => [file, idsIn(readFileSync(join(OUT, file), 'utf8'))]));
  const problems = [];
  for (const file of files) {
    const html = readFileSync(join(OUT, file), 'utf8');
    for (const [, attr] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const href = attr.replace(/&amp;/g, '&');
      const local = href.startsWith(SITE_PATH) ? href.slice(SITE_PATH.length) || './' : href;
      if (local.startsWith('#')) {
        if (local.length > 1 && !ids.get(file).has(decodeURIComponent(local.slice(1)))) problems.push(`${file}: ${href}`);
        continue;
      }
      const target = resolveInternalHref(href.startsWith(SITE_PATH) ? '' : file, local);
      if (!target) continue;
      if (!target.file || !existsSync(join(OUT, target.file))) problems.push(`${file}: ${href}`);
      else if (target.fragment && ids.has(target.file) && !ids.get(target.file).has(decodeURIComponent(target.fragment))) {
        problems.push(`${file}: ${href} (no such anchor)`);
      }
    }
  }
  if (problems.length) throw new Error(`Broken internal links:\n  ${problems.join('\n  ')}`);
  return files.length;
}

function idsIn(html) {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
}

function main() {
  const docs = {
    readme: read('README.md'),
    changelog: read('CHANGELOG.md'),
    security: read('SECURITY.md'),
    contributing: read('CONTRIBUTING.md'),
    pkg,
    repoUrl: REPO_URL,
  };
  const template = read('site/_templates/page.html');

  rmSync(OUT, { recursive: true, force: true });
  cpSync(SOURCE, OUT, {
    recursive: true,
    filter: (source) => !relative(SOURCE, source).split('/').some((part) => part.startsWith('_')),
  });
  buildHome(docs);
  buildPages(docs, template);
  buildNotFound(template);
  buildSitemap();
  const count = checkLinks();
  console.log(`Built ${count} pages into ${relative(ROOT, OUT)}/ for ${SITE_URL}`);
}

main();
