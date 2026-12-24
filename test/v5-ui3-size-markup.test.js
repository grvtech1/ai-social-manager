// UI3 step 3, second look: a rule counts only if it lands on the right ELEMENT of the real view markup (not just if its text exists).
// The views are rendered (no browser), the markup is read into a small tree, and the v5 styles are applied to it with a small cascade
// (specificity, then file order; one media level: none). Anything this reader does not know (an unknown pseudo-class) matches nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { linesView } from '../public/v5/features/script/lines.view.js';
import { frameView } from '../public/v5/features/make/board.view.js';

const FILES = ['tokens', 'base', 'components', 'home', 'videos', 'post', 'edit', 'script', 'make', 'results', 'review', 'settings'];
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
function parseRules(css, media = null) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) { depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0; j += 1; }
    const head = css.slice(i, open).trim();
    const body = css.slice(open + 1, j - 1);
    if (head.startsWith('@media')) out.push(...parseRules(body, head));
    else if (!head.startsWith('@')) out.push({ selectors: head.split(/,(?![^(]*\))/).map((s) => s.trim().replace(/\s+/g, ' ')), media, decls: Object.fromEntries(body.split(';').map((d) => d.split(/:(.*)/s)).filter((p) => p.length > 1).map(([k, v]) => [k.trim().toLowerCase(), v.trim()])) });
    i = j;
  }
  return out;
}
const SHEET = FILES.flatMap((f) => parseRules(strip(fs.readFileSync(new URL(`../public/v5/css/${f}.css`, import.meta.url), 'utf8'))).map((r) => ({ ...r, file: f })))
  .map((r, order) => ({ ...r, order })).filter((r) => r.media === null);

// ---- markup -> tree ----
const VOID = new Set(['img', 'br', 'input', 'hr', 'source']);
function tree(markup) {
  const root = { tag: '#root', classes: [], children: [], parent: null };
  let cur = root;
  for (const m of String(markup).matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, close, tagRaw, attrs, self] = m;
    const tag = tagRaw.toLowerCase();
    if (close) { let n = cur; while (n && n.tag !== tag) n = n.parent; if (n?.parent) cur = n.parent; continue; }
    const node = { tag, classes: (/class="([^"]*)"/.exec(attrs)?.[1] ?? '').split(/\s+/).filter(Boolean), children: [], parent: cur };
    cur.children.push(node);
    if (!VOID.has(tag) && !self) cur = node;
  }
  return root;
}
const walk = (n) => [n, ...n.children.flatMap(walk)];

// ---- selector matching ----
const compoundOf = (text) => {
  const hasMatch = /:has\(\s*§\s*([^)]*)\)/.exec(text);
  const rest = text.replace(/:has\([^)]*\)/g, '');
  if (/[:[#*]/.test(rest)) return null; // pseudo-classes, attributes, ids: not read here
  return { tag: /^[a-z][\w-]*/i.exec(rest)?.[0] ?? null, classes: [...rest.matchAll(/\.([\w-]+)/g)].map((m) => m[1]), hasChild: hasMatch ? [...hasMatch[1].matchAll(/\.([\w-]+)/g)].map((m) => m[1]) : [] };
};
function partsOf(selector) {
  const tokens = selector.replace(/:has\([^)]*\)/g, (m) => m.replace('>', '§').replace(/\s+/g, '')).replace(/\s*>\s*/g, ' > ').split(' ').filter(Boolean);
  const parts = [];
  let comb = ' ';
  for (const t of tokens) { if (t === '>') { comb = '>'; continue; } const c = compoundOf(t); if (!c) return null; parts.push({ ...c, comb }); comb = ' '; }
  return parts;
}
const fits = (n, c) => (!c.tag || n.tag === c.tag) && c.classes.every((k) => n.classes.includes(k)) && c.hasChild.every((k) => n.children.some((ch) => ch.classes.includes(k)));
function matches(node, parts, at = parts.length - 1) {
  if (!fits(node, parts[at])) return false;
  if (at === 0) return true;
  if (parts[at].comb === '>') return !!node.parent && matches(node.parent, parts, at - 1);
  for (let p = node.parent; p; p = p.parent) if (matches(p, parts, at - 1)) return true;
  return false;
}
const weight = (parts) => parts.reduce((s, c) => s + c.classes.length + c.hasChild.length, 0) * 100 + parts.filter((c) => c.tag).length;
/** The value `prop` has on `node` after the cascade (specificity, then the later rule), or undefined. */
function used(node, prop) {
  let best = null;
  for (const r of SHEET) {
    if (!(prop in r.decls)) continue;
    for (const s of r.selectors) {
      const parts = partsOf(s);
      if (!parts || !matches(node, parts)) continue;
      const w = weight(parts);
      if (!best || w > best.w || (w === best.w && r.order >= best.order)) best = { w, order: r.order, v: r.decls[prop] };
    }
  }
  return best?.v;
}

// ---- colours ----
const TOKENS = {};
for (const r of SHEET.filter((x) => x.file === 'tokens')) for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--')) TOKENS[k.slice(2)] = v;
const hex = (t) => { t = String(t).replace(/var\(--([\w-]+)\)/g, (_, n) => TOKENS[n] ?? '').trim().toLowerCase(); if (/^#[0-9a-f]{3}$/.test(t)) t = `#${[...t.slice(1)].map((h) => h + h).join('')}`; const m = /^#([0-9a-f]{6})$/.exec(t); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const lum = ([r, g, b]) => { const c = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (a, front, back) => front.map((v, i) => Math.round(a * v + (1 - a) * back[i]));
const wash = (value) => { // [rgb, alpha] of a background value, alpha 0 when there is none
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(String(value ?? '').trim());
  return m ? { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], a: Number(m[4]) } : { rgb: [255, 255, 255], a: 0 };
};

// ---- D3: every layer drawn over a text card counts ----
const card = (kind) => ({ kind, card: true, cardText: 'Hello', n: 1, lookCls: 'lk-text', tag: 't-text', lookLabel: 'Text card', progress: kind === 'making' ? 40 : null, status: { title: 'Waiting', detail: 'later', label: 'Waiting' } });
test('D3: a text card that waits, is made or is paused is 4.5:1 once the card opacity AND every wash drawn over it in the markup are counted', () => {
  for (const kind of ['queued', 'making', 'paused']) {
    const root = tree(`<div class="make-page">${frameView(card(kind))}</div>`);
    const nodes = walk(root);
    const text = nodes.find((n) => n.classes.includes('mk-txt'));
    const frame = text.parent;
    assert.ok(frame.classes.includes(`k-${kind}`), kind);
    const veils = frame.children.filter((n) => n.classes.includes('mk-ov'));
    assert.ok(veils.length >= 1, `${kind}: the state words are drawn over the card in the same frame`);
    const alpha = Number(used(text, 'opacity') ?? 1);
    const page = [255, 255, 255];
    let ink = over(alpha, hex('var(--ink)'), page);
    let paper = over(alpha, hex('var(--yellow)'), page);
    for (const v of veils) { const w = wash(used(v, 'background')); ink = over(w.a, w.rgb, ink); paper = over(w.a, w.rgb, paper); }
    assert.ok(contrast(ink, paper) >= 4.5, `${kind}: ${contrast(ink, paper).toFixed(2)}:1 (opacity ${alpha}, ${veils.length} wash)`);
  }
});

// ---- Script: which element gets which rule ----
const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const scriptTree = () => tree(`<div class="script-page">${linesView(fromLooks(DATA), { menu: { lineId: 's3', active: 'clip' } })}</div>`);

test('Script: only the look tag in the line\'s own cell is a 40/44 px control; the option tags in the look menu keep their size (the option row is the control)', () => {
  const nodes = walk(scriptTree());
  const tags = nodes.filter((n) => n.classes.includes('tag'));
  const own = tags.filter((n) => n.parent.classes.includes('lk'));
  const inMenu = tags.filter((n) => n.parent.classes.includes('lo'));
  assert.ok(own.length >= 3 && inMenu.length >= 3, `${own.length} own tags, ${inMenu.length} menu tags`);
  for (const n of own) assert.equal(used(n, 'min-height'), 'var(--ctl)');
  for (const n of inMenu) assert.equal(used(n, 'min-height'), undefined, 'a menu tag gets no height of its own');
  for (const n of nodes.filter((x) => x.classes.includes('lo'))) assert.equal(used(n, 'min-height'), 'var(--ctl)');
});

test('Script: the look cell is a plain cell, not the Videos look card, and its column grows with its words instead of a fixed 150 px', () => {
  const nodes = walk(scriptTree());
  const cell = nodes.find((n) => n.classes.includes('lk') && n.parent.classes.includes('ln'));
  const no = (v) => v === undefined || v === 'none' || v === '0' || v === 'transparent';
  for (const prop of ['background', 'box-shadow', 'padding', 'border-radius']) assert.ok(no(used(cell, prop)), `${prop}: ${used(cell, prop)}`);
  const row = nodes.find((n) => n.classes.includes('ln'));
  const columns = used(row, 'grid-template-columns');
  assert.match(columns, /minmax\(\s*150px,\s*max-content\s*\)\s*$/, columns);
});

// ---- Make: the watch link ----
test('D1: the watch link itself (the <a>) is a control-height box in both places it is drawn', () => {
  const sources = ['board.view.js', 'detail.view.js'].map((f) => fs.readFileSync(new URL(`../public/v5/features/make/${f}`, import.meta.url), 'utf8'));
  const found = sources.flatMap((s) => [...s.matchAll(/html`(<(?:a|p|span)[^`]*mk-watch[^`]*)`/g)].map((m) => m[1].replace(/\$\{[^}]*\}/g, 'x')));
  assert.equal(found.length, 3, 'the link, the laptop-only note and the clip link');
  const links = found.flatMap((m) => walk(tree(`<div class="make-page">${m}</div>`)).filter((n) => n.tag === 'a'));
  assert.equal(links.length, 2);
  for (const a of links) {
    assert.equal(used(a, 'min-height'), 'var(--ctl)', `a.${a.classes.join('.')} inside ${a.parent.tag}.${a.parent.classes.join('.')}`);
    assert.match(used(a, 'display') ?? 'inline', /^(inline-)?flex$|^block$/, 'min-height needs a box, not an inline');
  }
});
