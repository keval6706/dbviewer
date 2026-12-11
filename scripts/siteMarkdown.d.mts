// Types for siteMarkdown.mjs, so TypeScript tests can import it.
import type { RewriteOptions } from './siteContent.mjs';

export interface RenderedHeading {
  level: number;
  id: string;
  html: string;
}
export interface SiteRenderer {
  render(markdown: string, options?: { fromDir?: string; headingShift?: number }): string;
  heading(level: number, innerHtml: string, wantedId: string): string;
  headings(): RenderedHeading[];
}

export function createRenderer(options: RewriteOptions & { headingShift?: number }): SiteRenderer;
export function headingHtml(level: number, id: string, innerHtml: string): string;
