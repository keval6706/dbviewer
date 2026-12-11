/**
 * A small evaluator for the subset of VS Code `when` clauses used by package.json menus:
 * `key == value`, `key != value`, `key =~ /regex/`, bare context keys, `!`, `&&`, `||` and parentheses.
 */
export type WhenContext = Readonly<Record<string, string | boolean | undefined>>;

type Token = { readonly kind: 'op'; readonly value: string } | { readonly kind: 'atom'; readonly value: string };

const ATOM = /^(?:[A-Za-z_][\w.]*\s*(?:==|!=)\s*[^\s()&|]+|[A-Za-z_][\w.]*\s*=~\s*\/(?:\\.|[^/\\])*\/[a-z]*|[A-Za-z_][\w.]*)/;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let rest = text.trim();
  while (rest.length) {
    const op = /^(&&|\|\||!|\(|\))/.exec(rest);
    const atom = op ? null : ATOM.exec(rest);
    const match = op ?? atom;
    if (!match) throw new Error(`Cannot parse when clause near: ${rest}`);
    tokens.push(op ? { kind: 'op', value: match[0] } : { kind: 'atom', value: match[0] });
    rest = rest.slice(match[0].length).trimStart();
  }
  return tokens;
}

function atomValue(atom: string, context: WhenContext): boolean {
  const regex = /^([\w.]+)\s*=~\s*\/(.*)\/([a-z]*)$/.exec(atom);
  if (regex) return new RegExp(regex[2], regex[3]).test(String(context[regex[1]] ?? ''));
  const compare = /^([\w.]+)\s*(==|!=)\s*(.+)$/.exec(atom);
  if (compare) {
    const equal = String(context[compare[1]] ?? '') === compare[3];
    return compare[2] === '==' ? equal : !equal;
  }
  const value = context[atom];
  return value === 'false' ? false : atom === 'true' ? true : Boolean(value);
}

/** True when the clause holds in the context; an empty clause always holds. */
export function evaluateWhen(clause: string | undefined, context: WhenContext): boolean {
  if (!clause?.trim()) return true;
  const tokens = tokenize(clause);
  let position = 0;
  const peek = (): Token | undefined => tokens[position];
  const orExpr = (): boolean => {
    let value = andExpr();
    while (peek()?.value === '||') {
      position++;
      const right = andExpr();
      value = value || right;
    }
    return value;
  };
  const andExpr = (): boolean => {
    let value = unary();
    while (peek()?.value === '&&') {
      position++;
      const right = unary();
      value = value && right;
    }
    return value;
  };
  const unary = (): boolean => {
    const token = tokens[position++];
    if (!token) throw new Error(`Unexpected end of when clause: ${clause}`);
    if (token.kind === 'op' && token.value === '!') return !unary();
    if (token.kind === 'op' && token.value === '(') {
      const value = orExpr();
      if (tokens[position++]?.value !== ')') throw new Error(`Missing ) in when clause: ${clause}`);
      return value;
    }
    if (token.kind === 'atom') return token.value === 'false' ? false : atomValue(token.value, context);
    throw new Error(`Unexpected ${token.value} in when clause: ${clause}`);
  };
  const result = orExpr();
  if (position !== tokens.length) throw new Error(`Trailing tokens in when clause: ${clause}`);
  return result;
}
