// Pure helpers that cut the repository's Markdown docs into pieces for the website.
// No file system access and no dependencies, so they are easy to unit test.

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Lower-case, hyphen-separated id for a heading text (Markdown formatting removed). */
export function slugify(text) {
  return String(text)
    .replace(/[`*_~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Headings of a Markdown text, ignoring `#` lines inside fenced code blocks. */
export function headings(markdown) {
  const out = [];
  let inFence = false;
  markdown.split('\n').forEach((line, index) => {
    if (FENCE.test(line)) inFence = !inFence;
    if (inFence) return;
    const match = HEADING.exec(line);
    if (match) out.push({ line: index, depth: match[1].length, title: match[2] });
  });
  return out;
}

/**
 * Body of the first heading at `depth` whose title equals `title` (case-insensitive),
 * up to the next heading of the same or a higher level. Returns null when it is missing.
 */
export function extractSection(markdown, title, depth = 2) {
  const lines = markdown.split('\n');
  const all = headings(markdown);
  const wanted = title.trim().toLowerCase();
  const start = all.findIndex((h) => h.depth === depth && h.title.trim().toLowerCase() === wanted);
  if (start === -1) return null;
  const end = all.slice(start + 1).find((h) => h.depth <= depth);
  return lines
    .slice(all[start].line + 1, end ? end.line : lines.length)
    .join('\n')
    .trim();
}

/**
 * Splits a Markdown text at headings of `depth`. The text before the first such heading is
 * returned as `preamble`; each section keeps its body without the heading line.
 */
export function splitSections(markdown, depth) {
  const lines = markdown.split('\n');
  const marks = headings(markdown).filter((h) => h.depth === depth);
  const preamble = lines.slice(0, marks.length ? marks[0].line : lines.length).join('\n').trim();
  const sections = marks.map((mark, i) => ({
    title: mark.title,
    body: lines
      .slice(mark.line + 1, i + 1 < marks.length ? marks[i + 1].line : lines.length)
      .join('\n')
      .trim(),
  }));
  return { preamble, sections };
}

/**
 * Top-level bullet items of a Markdown text with their bold lead label
 * (`- **Label**: text` gives "Label"). Continuation lines stay with their item.
 * `rest` holds the blocks that are not part of a top-level list.
 */
export function listItems(markdown) {
  const items = [];
  const rest = [];
  let current = null;
  let restBlock = [];
  const flushRest = () => {
    if (restBlock.join('').trim()) rest.push(restBlock.join('\n').trim());
    restBlock = [];
  };
  for (const line of markdown.split('\n')) {
    if (/^[-*] /.test(line)) {
      flushRest();
      const label = /^[-*] \*\*(.+?)\*\*/.exec(line);
      current = { label: label ? label[1].replace(/[:.]$/, '') : null, markdown: line };
      items.push(current);
    } else if (current && (/^\s+\S/.test(line) || line.trim() === '')) {
      current.markdown += `\n${line}`;
    } else {
      current = null;
      restBlock.push(line);
    }
  }
  flushRest();
  for (const item of items) item.markdown = item.markdown.trimEnd();
  return { items, rest };
}

/** The items whose label matches each of `labels`, in that order; throws if one is missing. */
export function pickListItems(markdown, labels) {
  const { items } = listItems(markdown);
  return labels.map((label) => {
    const found = items.find((item) => item.label === label);
    if (!found) throw new Error(`No list item labelled "${label}"`);
    return found.markdown;
  });
}

/** The first paragraph (blank-line separated block) that contains `needle`; throws if none does. */
export function findParagraph(markdown, needle) {
  const found = markdown.split(/\n\s*\n/).find((block) => block.includes(needle));
  if (!found) throw new Error(`No paragraph contains "${needle}"`);
  return found.trim();
}

/** The first sentence that contains `needle`, with line breaks folded; throws if none does. */
export function findSentence(markdown, needle) {
  const sentences = findParagraph(markdown, needle).replace(/\s*\n\s*/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z])/);
  return sentences.find((sentence) => sentence.includes(needle)).trim();
}

/**
 * Where a link written in a repository Markdown file should point on the website.
 * - absolute URLs, `mailto:` and `#fragment` links stay as they are;
 * - `site:path` (used in text written for the site) is a link to a site page;
 * - other schemes (`javascript:` and the like) are dropped (null);
 * - a repo file with its own page (`pages` maps repo path to site path) becomes a site link,
 *   relative to the current page through `base` ("" on the home page, "../" one level down);
 * - any other repo path becomes a GitHub URL (`tree` for folders, `blob` for files).
 */
export function rewriteHref(href, { repoUrl, branch = 'main', pages = {}, base = '', fromDir = '' }) {
  const value = String(href ?? '').trim();
  if (value === '' || value.startsWith('#')) return value;
  if (/^(https?:|mailto:)/i.test(value) || value.startsWith('//')) return value;
  if (value.startsWith('site:')) return `${base}${value.slice(5)}` || './';
  if (SCHEME.test(value)) return null;

  const [pathPart, fragment] = splitFragment(value);
  const repoPath = normalizePath(fromDir ? `${fromDir}/${pathPart}` : pathPart);
  if (repoPath === null) return null;
  const hash = fragment ? `#${fragment}` : '';
  if (Object.hasOwn(pages, repoPath)) return `${base}${pages[repoPath]}${hash}` || './';
  const kind = value.endsWith('/') || repoPath === '' ? 'tree' : 'blob';
  return `${repoUrl}/${kind}/${branch}/${repoPath}${hash}`;
}

function splitFragment(value) {
  const at = value.indexOf('#');
  return at === -1 ? [value, ''] : [value.slice(0, at), value.slice(at + 1)];
}

/** Resolves `.` and `..` segments; returns null when the path climbs above the root. */
function normalizePath(path) {
  const out = [];
  for (const segment of path.replace(/^\.\//, '').split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (!out.length) return null;
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.join('/');
}

/**
 * Splits a Keep a Changelog file into releases: `## [1.0.0] - 2026-12-11` gives
 * { version: '1.0.0', date: '2026-12-11', body }. An empty Unreleased section is left out.
 * `intro` is the text between the title and the first release; `links` holds the
 * reference definitions at the end (`[1.0.0]: https://…`), keyed by lower-case label.
 */
export function splitChangelog(markdown) {
  const links = {};
  const withoutDefs = markdown
    .split('\n')
    .filter((line) => {
      const def = /^\[([^\]]+)\]:\s*(\S+)\s*$/.exec(line);
      if (def) links[def[1].toLowerCase()] = def[2];
      return !def;
    })
    .join('\n');
  const { preamble, sections } = splitSections(withoutDefs, 2);
  const intro = preamble.replace(/^#\s+.*\n?/, '').trim();
  const releases = sections
    .map(({ title, body }) => {
      const match = /^\[?([^\]\s]+)\]?(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/.exec(title);
      return { version: match ? match[1] : title, date: match?.[2] ?? null, body };
    })
    .filter((release) => !(release.version.toLowerCase() === 'unreleased' && release.body === ''));
  return { intro, releases, links };
}

/**
 * The output file an internal link points at, relative to the site root, or null for
 * external links, `mailto:` and same-page fragments. `fromFile` is the linking page,
 * relative to the site root (e.g. "features/index.html"). Folder links get "index.html".
 */
export function resolveInternalHref(fromFile, href) {
  const value = String(href ?? '').trim();
  if (value === '' || value.startsWith('#') || SCHEME.test(value) || value.startsWith('//')) return null;
  const [withoutHash, fragment] = splitFragment(value.split('?')[0]);
  const fromDir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const joined = withoutHash.startsWith('/') ? withoutHash.slice(1) : fromDir ? `${fromDir}/${withoutHash}` : withoutHash;
  let file = normalizePath(joined);
  if (file === null) return { file: null, fragment };
  if (withoutHash === '' || withoutHash.endsWith('/') || file === '') file = file ? `${file}/index.html` : 'index.html';
  return { file, fragment };
}

/** "2026-12-11" as "11 December 2026". */
export function formatDate(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** Escapes text for use in HTML content and attribute values. */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
