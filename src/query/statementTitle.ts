/** Longest result-tab title kept from a comment or a rename. */
export const MAX_TITLE_LENGTH = 80;

const TITLE_COMMENT = /^--\s*(?:title|name)\s*:\s*(.*?)\s*$/i;
const LINE_COMMENT = /^\s*--/;

function titleIn(commentLines: readonly string[]): string | undefined {
  // The comment nearest the statement wins.
  for (const line of [...commentLines].reverse()) {
    const title = TITLE_COMMENT.exec(line.trim())?.[1];
    if (title) return title.slice(0, MAX_TITLE_LENGTH);
  }
  return undefined;
}

/** The `--` comment lines at the start of a statement, before its first line of SQL. */
function leadingComments(statement: string): string[] {
  const lines = statement.split(/\r?\n/);
  const end = lines.findIndex((line) => line.trim() !== '' && !LINE_COMMENT.test(line));
  return (end < 0 ? lines : lines.slice(0, end)).filter((line) => LINE_COMMENT.test(line));
}

/** The `--` comment lines directly above a statement: the last lines of the text before it, with no blank line between. */
function commentsAbove(preceding: string): string[] {
  const lines = preceding.replace(/[ \t]+$/, '').split(/\r?\n/);
  // The statement's own line may start after other text on it (e.g. "select 1; select 2").
  if (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  const block: string[] = [];
  for (let i = lines.length - 1; i >= 0 && LINE_COMMENT.test(lines[i]); i--) {
    block.unshift(lines[i]);
  }
  return block;
}

/**
 * A result-tab name from a `-- title: Monthly revenue` (or `-- name: …`) comment directly above the
 * statement: inside the statement's leading comments, or else in the text just before it.
 */
export function statementTitle(statement: string, preceding = ''): string | undefined {
  return titleIn(leadingComments(statement)) ?? titleIn(commentsAbove(preceding));
}
