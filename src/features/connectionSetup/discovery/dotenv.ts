/**
 * Parses .env files. Values may be unquoted, 'single-quoted' (literal) or "double-quoted" (with \n
 * escapes); ${VAR}, ${VAR:-default} and $VAR refer to earlier keys in the same file.
 * Contents are secrets: callers must never log them.
 */
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;
const MAX_KEYS = 2000;

/** Expands ${VAR}, ${VAR:-default}, ${VAR-default} and $VAR from `vars`; unknown names become ''. */
export function interpolate(text: string, vars: ReadonlyMap<string, string>): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?-)([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, braced, op, fallback, bare) => {
    const name = (braced ?? bare) as string;
    const value = vars.get(name);
    if (op === ':-') return value ? value : (fallback ?? '');
    if (op === '-') return value ?? (fallback ?? '');
    return value ?? '';
  });
}

function unquoted(raw: string): string {
  // An unquoted value ends at " #" (an inline comment).
  return raw.replace(/\s+#.*$/, '').trim();
}

function valueOf(raw: string, vars: ReadonlyMap<string, string>): string {
  const text = raw.trim();
  const quote = text[0];
  if (quote === "'" || quote === '"' || quote === '`') {
    const end = text.indexOf(quote, 1);
    const body = end > 0 ? text.slice(1, end) : text.slice(1);
    if (quote !== '"') return body;
    return interpolate(body.replace(/\\n/g, '\n').replace(/\\(["\\$])/g, '$1'), vars);
  }
  return interpolate(unquoted(text), vars);
}

/** Keys and values of a .env file, in file order; later duplicates win. */
export function parseDotEnv(text: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (vars.size >= MAX_KEYS) break;
    const match = LINE.exec(line);
    if (match) vars.set(match[1], valueOf(match[2], vars));
  }
  return vars;
}
