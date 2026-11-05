// R4-V2 F3: shared helpers for the v2 style gates (dependency-free: node built-ins only).
// Not a test file (the npm script runs test/*.test.js); the v2-*.test.js files import it.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const V2 = path.join(ROOT, 'public', 'v2');
export const CSS_DIR = path.join(V2, 'css');
export const FONT_DIR = path.join(V2, 'fonts');

export const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every file under dir whose name passes the filter, as paths relative to dir (forward slashes). */
export function walk(dir, filter = () => true, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, filter, base);
    return filter(e.name) ? [path.relative(base, p).split(path.sep).join('/')] : [];
  });
}

/** All v2 stylesheets: [{ file: 'tokens.css' | 'looks/reelpop.css' | ..., text }]. */
export function cssFiles() {
  return walk(CSS_DIR, (n) => n.endsWith('.css')).map((file) => ({ file, text: fs.readFileSync(path.join(CSS_DIR, file), 'utf8') }));
}

/**
 * Flat rule list. @media / @container / @supports / @layer blocks are containers: their rules come back with `at` set
 * to the at-rule prelude; @font-face and @keyframes bodies come back as one rule with that name as `sel`.
 * Comments are removed first. No CSS nesting is expected in v2 (a nested rule would show up inside `body`).
 */
export function parseRules(src, at = '') {
  const css = stripComments(src);
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (semi !== -1 && (open === -1 || semi < open)) { i = semi + 1; continue; } // @import / @layer statements
    if (open === -1) break;
    const sel = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const body = css.slice(open + 1, j - 1);
    if (/^@(media|container|supports|layer)\b/.test(sel)) out.push(...parseRules(body, at ? `${at} | ${sel}` : sel));
    else out.push({ at, sel, body: body.trim() });
    i = j;
  }
  return out;
}

/** Declarations of a rule body: [{ prop, value }] (splits on ; outside parentheses and quotes). */
export function declarations(body) {
  const out = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (const ch of body) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const k = d.indexOf(':');
      return k === -1 ? null : { prop: d.slice(0, k).trim(), value: d.slice(k + 1).trim() };
    })
    .filter(Boolean);
}

/** Selectors of a rule, split on top-level commas (not inside :is() / :not() / [attr="a,b"]). */
export function selectors(sel) {
  const out = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (const ch of sel) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** Custom properties of a CSS text: { '--name': 'value' } (later declarations win). */
export const customProps = (text) => Object.fromEntries([...stripComments(text).matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)].map((m) => [m[1], m[2].trim()]));

/** Every rule (outside tokens.css) that reads var(--name): [{ file, at, sel, selectors, prop }]. */
export function readersOf(name) {
  const re = new RegExp(`var\\(\\s*${name}\\s*[,)]`);
  return cssFiles()
    .filter((f) => f.file !== 'tokens.css')
    .flatMap((f) => parseRules(f.text)
      .filter((r) => !r.sel.startsWith('@'))
      .flatMap((r) => declarations(r.body).filter((d) => re.test(d.value)).map((d) => ({ file: f.file, at: r.at, sel: r.sel, selectors: selectors(r.sel), prop: d.prop }))));
}
