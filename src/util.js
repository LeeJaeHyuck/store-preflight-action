/**
 * @typedef {'critical'|'high'|'medium'|'low'} Severity
 * @typedef {{ ruleId: string, severity: Severity, platform: 'ios'|'android'|'all', file: string, line: number, message: string, fix?: string }} Finding
 */

/** @returns {Finding} */
export function finding(ruleId, severity, platform, file, line, message, fix) {
  return { ruleId, severity, platform, file, line: line || 1, message, fix };
}

export function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** 1-based line of the first occurrence of `needle`, or 1. */
export function lineOf(text, needle) {
  const i = text.indexOf(needle);
  return i < 0 ? 1 : lineAt(text, i);
}

const blank = (s) => s.replace(/[^\n]/g, ' ');

/** Replace comments with spaces so offsets and line numbers stay valid. */
export function stripXmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, blank);
}

export function stripCComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:"'\\])\/\/.*$/gm, (m, p) => p + blank(m.slice(p.length)));
}

export function* walkStrings(value, path = '') {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (let i = 0; i < value.length; i++) yield* walkStrings(value[i], `${path}[${i}]`);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* walkStrings(v, path ? `${path}.${k}` : k);
}

export function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Flat list of `<key>` + scalar value pairs in a plist (nested dicts are flattened). */
export function plistEntries(text) {
  const clean = stripXmlComments(text);
  const re = /<key>\s*([^<]+?)\s*<\/key>\s*(?:<string>([\s\S]*?)<\/string>|<string\s*\/>|<(true|false)\s*\/>)/g;
  const out = [];
  for (let m; (m = re.exec(clean)); ) {
    out.push({
      key: decode(m[1]),
      kind: m[3] ? m[3] : 'string',
      value: m[3] ? m[3] : decode(m[2] ?? ''),
      line: lineAt(clean, m.index),
    });
  }
  return out;
}

/** Shorten a secret for safe display. */
export function redact(secret) {
  return `${secret.slice(0, 4)}… (${secret.length} chars)`;
}

export function globToRegExp(glob) {
  const g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') i++;
        re += '(?:.*/)?';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
