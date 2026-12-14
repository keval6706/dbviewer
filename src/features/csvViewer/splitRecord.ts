/**
 * Splits the text of one record into its cells. `text` may be followed by line ends. Follows the same
 * rules as scanRecords: a cell is quoted when it starts with a quote that is closed within the record.
 */
export function splitRecord(text: string, delimiter: string): string[] {
  const cells: string[] = [];
  let at = 0;
  for (;;) {
    let cell = '';
    if (text[at] === '"') {
      const close = closingQuote(text, at + 1);
      if (close !== -1) {
        cell = text.slice(at + 1, close).replaceAll('""', '"');
        at = close + 1;
      }
    }
    const end = cellEnd(text, at, delimiter);
    cells.push(cell + text.slice(at, end));
    if (text[end] !== delimiter) return cells;
    at = end + 1;
  }
}

function closingQuote(text: string, from: number): number {
  for (let at = text.indexOf('"', from); at !== -1; at = text.indexOf('"', at + 2)) {
    if (text[at + 1] !== '"') return at;
  }
  return -1;
}

function cellEnd(text: string, from: number, delimiter: string): number {
  for (let at = from; at < text.length; at++) {
    const c = text[at];
    if (c === delimiter || c === '\n' || c === '\r') return at;
  }
  return text.length;
}
