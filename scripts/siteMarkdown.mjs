// Markdown to HTML for the website, built on `marked`.
// Raw HTML in the Markdown is escaped (shown as text), links are rewritten for the site,
// headings get ids and a hover anchor, and tables are wrapped so they can scroll sideways.

import { Marked } from 'marked';
import { escapeHtml, rewriteHref, slugify } from './siteContent.mjs';

/**
 * Creates a renderer that shares one id registry, so several Markdown pieces rendered
 * onto the same page never produce duplicate ids.
 * Options: { repoUrl, branch, pages, base, headingShift } (see rewriteHref; headingShift
 * moves heading levels, e.g. -1 turns `###` into <h2>).
 */
export function createRenderer(options) {
  const used = new Set();
  const collected = [];

  const uniqueId = (wanted) => {
    const root = wanted || 'section';
    let id = root;
    for (let n = 2; used.has(id); n += 1) id = `${root}-${n}`;
    used.add(id);
    return id;
  };

  const render = (markdown, { fromDir = '', headingShift = options.headingShift ?? 0 } = {}) => {
    const marked = new Marked({ gfm: true });
    marked.use({
      renderer: {
        html: ({ text }) => escapeHtml(text),
        heading({ tokens, depth, text }) {
          const level = Math.min(6, Math.max(2, depth + headingShift));
          const anchorId = uniqueId(slugify(text));
          const inner = this.parser.parseInline(tokens);
          collected.push({ level, id: anchorId, html: inner });
          return headingHtml(level, anchorId, inner);
        },
        link({ href, title, tokens }) {
          const inner = this.parser.parseInline(tokens);
          const target = rewriteHref(href, { ...options, fromDir });
          if (target === null) return inner;
          const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
          return `<a href="${escapeHtml(target)}"${titleAttr}>${inner}</a>`;
        },
        image({ text }) {
          // Repository images (badges, the README logo) do not belong in the page body.
          return escapeHtml(text ?? '');
        },
      },
    });
    const html = marked.parse(markdown, { async: false });
    return html
      .replace(/<table>/g, '<div class="table-wrap" tabindex="0" role="region" aria-label="Table (scrolls sideways)"><table>')
      .replace(/<\/table>/g, '</table></div>');
  };

  return {
    render,
    /** A heading written by hand (`innerHtml` must already be escaped), listed like generated ones. */
    heading(level, innerHtml, wantedId) {
      const id = uniqueId(wantedId);
      collected.push({ level, id, html: innerHtml });
      return headingHtml(level, id, innerHtml);
    },
    /** Every heading rendered so far, as { level, id, html }. */
    headings: () => [...collected],
  };
}

export function headingHtml(level, id, innerHtml) {
  const anchor = `<a class="anchor" href="#${escapeHtml(id)}" aria-label="Link to this section">#</a>`;
  return `<h${level} id="${escapeHtml(id)}">${innerHtml} ${anchor}</h${level}>\n`;
}
