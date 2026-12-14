// Test helper (App v5 W1.3): the text of every string and template literal in a script, without comments. Template text
// keeps a NUL where a ${...} was, and the literals inside a ${...} come out too. Pure; no regex literal or comment confuses it.
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);

export function scanLiterals(src) {
  const out = [];
  let i = 0;
  let prev = ''; // the last significant character, to tell a regex literal from a divide
  const skipRegex = () => {
    i += 1;
    let inClass = false;
    while (i < src.length && (src[i] !== '/' || inClass)) {
      if (src[i] === '\\') i += 1;
      else if (src[i] === '[') inClass = true;
      else if (src[i] === ']') inClass = false;
      i += 1;
    }
    i += 1;
  };
  const quoted = (q) => {
    let s = '';
    i += 1;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') i += 1;
      s += src[i];
      i += 1;
    }
    i += 1;
    out.push(s);
  };
  const template = () => {
    let s = '';
    i += 1;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { s += '\u0000'; i += 2; code(true); continue; }
      s += src[i];
      i += 1;
    }
    i += 1;
    out.push(s);
  };
  const code = (inBraces) => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) i = src.length; continue; }
      if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 2; continue; }
      if (c === '/' && (prev === '' || REGEX_BEFORE.has(prev))) { skipRegex(); prev = 'r'; continue; }
      if (c === "'" || c === '"') { quoted(c); prev = 's'; continue; }
      if (c === '`') { template(); prev = 's'; continue; }
      if (inBraces && c === '{') depth += 1;
      if (inBraces && c === '}') { if (depth === 0) { i += 1; return; } depth -= 1; }
      if (!/\s/.test(c)) prev = c;
      i += 1;
    }
  };
  code(false);
  return out;
}
