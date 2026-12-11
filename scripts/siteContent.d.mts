// Types for siteContent.mjs, so TypeScript tests can import it.

export interface Heading {
  line: number;
  depth: number;
  title: string;
}
export interface Section {
  title: string;
  body: string;
}
export interface ListItem {
  label: string | null;
  markdown: string;
}
export interface Release {
  version: string;
  date: string | null;
  body: string;
}
export interface RewriteOptions {
  repoUrl: string;
  branch?: string;
  pages?: Record<string, string>;
  base?: string;
  fromDir?: string;
}

export function slugify(text: string): string;
export function headings(markdown: string): Heading[];
export function extractSection(markdown: string, title: string, depth?: number): string | null;
export function splitSections(markdown: string, depth: number): { preamble: string; sections: Section[] };
export function listItems(markdown: string): { items: ListItem[]; rest: string[] };
export function pickListItems(markdown: string, labels: string[]): string[];
export function findParagraph(markdown: string, needle: string): string;
export function findSentence(markdown: string, needle: string): string;
export function rewriteHref(href: string, options: RewriteOptions): string | null;
export function splitChangelog(markdown: string): { intro: string; releases: Release[]; links: Record<string, string> };
export function resolveInternalHref(fromFile: string, href: string): { file: string | null; fragment: string } | null;
export function formatDate(isoDate: string): string;
export function escapeHtml(text: string): string;
