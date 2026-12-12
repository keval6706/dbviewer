/**
 * In DuckDB a colon also separates: struct keys (`{'a': b}`), slices (`list[1:n]`). Finds those, so
 * they are not taken for `:name` parameters. Pure, unit-tested.
 */

interface Bracket {
  readonly open: string;
  /** `[` right after a value is a subscript; elsewhere it starts a list. */
  readonly subscript: boolean;
}

const VALUE_END = /[\p{L}\p{N}_$'"\])}]/u;

/** The last non-space character before `i` in the text as written, so a closing quote is seen. */
function previous(sql: string, i: number): string {
  return sql.slice(0, i).trimEnd().slice(-1);
}

/** Offsets of separating colons. `scan` is `sql` with comments and strings blanked out, same length. */
export function separatorColons(sql: string, scan: string): ReadonlySet<number> {
  const found = new Set<number>();
  const stack: Bracket[] = [];
  for (let i = 0; i < scan.length; i += 1) {
    const ch = scan[i];
    if (ch === '{' || ch === '(') {
      stack.push({ open: ch, subscript: false });
    } else if (ch === '[') {
      stack.push({ open: ch, subscript: VALUE_END.test(sql[i - 1] ?? '') });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      stack.pop();
    } else if (ch === ':') {
      const inside = stack.at(-1);
      const before = previous(sql, i);
      const afterKey = inside?.open === '{' && VALUE_END.test(before);
      const slice = inside?.subscript === true && before !== ':';
      if (afterKey || slice || before === "'") found.add(i);
    }
  }
  return found;
}
