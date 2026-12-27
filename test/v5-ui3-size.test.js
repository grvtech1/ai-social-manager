// UI3 step 3: one size for the whole app (review F7, D1-D6). The v5 stylesheets are read as text (no browser here).
// Targets: body text 16 px, helper text 13 px, nothing under 12 px; main buttons 48 px, other controls 44 px on a phone and
// 40 px on a laptop; text 4.5:1; control borders 3:1. The sizes live in tokens.css (--fs-*, --ctl*), screens only use them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const FILES = ['tokens', 'base', 'components', 'home', 'videos', 'add', 'post', 'edit', 'script', 'line-edit', 'script-tries', 'make', 'make-files', 'results', 'results-draw', 'review', 'review-change', 'settings', 'how'];
// Home keeps its own larger scale (17 px, 48-56 px buttons); every other screen follows the shared tokens.
const SCREENS = FILES.filter((f) => !['tokens', 'base', 'home'].includes(f));
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const SRC = Object.fromEntries(FILES.map((f) => [f, strip(fs.readFileSync(new URL(`../public/v5/css/${f}.css`, import.meta.url), 'utf8'))]));

// rules with their media query (one level of nesting is all these files use)
function parse(css, media = null) {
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
    if (head.startsWith('@media')) out.push(...parse(body, head.replace(/^@media\s*/, '')));
    else if (!head.startsWith('@')) out.push({ selectors: head.split(/,(?![^(]*\))/).map((s) => s.trim().replace(/\s+/g, ' ')), media, decls: Object.fromEntries(body.split(';').map((d) => d.split(/:(.*)/s)).filter((p) => p.length > 1).map(([k, v]) => [k.trim().toLowerCase(), v.trim()])) });
    i = j;
  }
  return out;
}
const RULES = Object.fromEntries(FILES.map((f) => [f, parse(SRC[f])]));
const TOKENS = {};
for (const r of RULES.tokens.filter((x) => x.media === null)) for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--')) TOKENS[k.slice(2)] = v; // the laptop values; a phone rule is read apart
const resolve = (v) => String(v).replace(/var\(--([\w-]+)\)/g, (_, n) => TOKENS[n] ?? '');
const px = (v) => { const m = /^(-?[\d.]+)px$/.exec(resolve(v).trim()); return m ? Number(m[1]) : null; };

// ---- colour helpers ----
const rgb = (t) => { t = resolve(t).trim().toLowerCase(); if (t === '#fff' || t === 'white') return [255, 255, 255]; if (/^#[0-9a-f]{3}$/.test(t)) t = `#${[...t.slice(1)].map((h) => h + h).join('')}`; const m = /^#([0-9a-f]{6})$/.exec(t); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const lum = ([r, g, b]) => { const c = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a, front, back) => front.map((v, i) => Math.round(a * v + (1 - a) * back[i]));

test('the size tokens exist: body 16, helper 13, floor 12, controls 40 (44 on a phone), main buttons 48', () => {
  assert.equal(px('var(--fs-body)'), 16);
  assert.equal(px('var(--fs-help)'), 13);
  assert.equal(px('var(--fs-min)'), 12);
  assert.equal(px('var(--ctl)'), 40);
  assert.equal(px('var(--ctl-main)'), 48);
  const phone = RULES.tokens.find((r) => r.media === '(max-width: 640px)' && r.selectors.includes(':root'));
  assert.equal(px(phone?.decls['--ctl']), 44, 'a phone gets 44 px controls');
});

test('the page text is the body size, so a screen that sets no size is 16 px (and an input is never under 16 px: no iOS zoom)', () => {
  const body = RULES.base.find((r) => r.selectors.includes('body'));
  assert.equal(px(body.decls['font-size']), 16);
});

test('D6: no text in any v5 stylesheet is under 12 px (SVG labels included)', () => {
  const small = [];
  for (const f of FILES) for (const r of RULES[f]) if (r.decls['font-size'] && px(r.decls['font-size']) !== null && px(r.decls['font-size']) < 12) small.push(`${f} ${r.selectors.join(', ')} ${r.decls['font-size']}`);
  assert.deepEqual(small, []);
});

// Text under 13 px is allowed only where a dense control needs it, and then it is the 12 px floor. Reason beside each.
const DENSE_12 = new Set([
  '.chip', '.kbd', '.tag', '.ai-chip', // badges and stickers: a word in a pill
  '.pick .k', '.mk-ct', '.mk-num', '.st.next b', '.st.now b', // a tag or a number inside a 22-26 px badge
  '.tx .ts', '.tx .pz', '.tx .tag', // the word-by-word transcript: time, pause and look marks sit inside running text
  '.blk text', '.mk-seg text', // SVG labels inside the 18-26 px timeline blocks
  '.mk-mini', '.mk-hand', '.mk-prev', '.mk-od', '.mk-rib', '.mk-est', '.mk-use', '.op .use', // text on a small thumbnail or shot frame
  '.make-page .mk-bfr .tag.t-riso', '.make-page .mk-fr .tag.t-riso', // the long look name "Paper drawing" in the shot frames (132 px wide at the narrowest): 12 px
  '.script-page .lk .fr.txtcard', '.script-page .frw .smp', // the 40 px sample card on a script line
]);
test('D6/F7: on every screen except Home, text is 16 px or more, or 13 px helper text; 12 px only in the listed dense places; nothing between', () => {
  const bad = [];
  for (const f of SCREENS) {
    for (const r of RULES[f]) {
      const size = px(r.decls['font-size']);
      if (size === null) continue;
      const ok = size >= 16 || (size >= 13 && size < 14) || (size === 12 && r.selectors.every((s) => DENSE_12.has(s)));
      if (!ok) bad.push(`${f}: ${r.selectors.join(', ')} ${r.decls['font-size']}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('main buttons are 48 px: the shared rule beats a screen rule that sets only a smaller min-height', () => {
  const rule = RULES.components.find((r) => r.selectors.includes('.btn.btn.k') && r.selectors.includes('.btn.btn.y'));
  assert.ok(rule, 'one shared rule for the black and the yellow button, doubled class so a screen cannot shrink it');
  assert.equal(px(rule.decls['min-height']), 48);
  const base = RULES.components.find((r) => r.selectors.includes('.btn'));
  assert.equal(base.decls['min-height'], 'var(--ctl)');
  assert.ok(!('height' in base.decls) || base.decls.height === 'auto', 'a button grows with its words');
  const sm = RULES.components.find((r) => r.selectors.includes('.btn.sm'));
  assert.ok(!('height' in sm.decls), 'a small button is the same height as the others, only its padding is smaller');
});

test('no screen rule can make a button shorter than its shared height: a .btn selector sets no px min-height under 48 once it is as specific as the shared rule', () => {
  const bad = [];
  for (const f of FILES) for (const r of RULES[f]) for (const s of r.selectors) {
    const last = s.split(' ').at(-1);
    const weight = (s.match(/[.#[:]/g) || []).length;
    const v = px(r.decls['min-height']);
    if (/\.btn(\.|$)/.test(last) && !/\.btn\.sm$/.test(last) && v !== null && v < 48 && weight >= 3) bad.push(`${f}: ${s} ${r.decls['min-height']}`);
  }
  assert.deepEqual(bad, []);
});

// D1/D2: every shared control gets the control height from the token, so a phone gets 44 px
const CONTROLS = [
  ['post', '.back'], ['components', '.pick .u'], ['post', '.st-link'], ['post', '.tg'], ['post', '.seg button'],
  ['edit', '.pb'], ['make', '.mk-watch'], ['make', '.mk-mode button'], ['script', '.script-page .lk > .tag'],
  ['script', '.script-page .ask-chip'], ['script', '.script-page .lo'], ['add', '.add-tick'], ['add', '.add-out'], ['add', '.add-about .in'],
];
test('D1/D2: back, undo, step, switch, tab, watch, look and chip controls take the control height (40 px laptop, 44 px phone)', () => {
  const bad = [];
  for (const [file, selector] of CONTROLS) {
    const rules = RULES[file].filter((r) => r.selectors.includes(selector) && r.media === null);
    const set = rules.map((r) => r.decls['min-height'] ?? r.decls.height).filter(Boolean).pop();
    const ok = set === 'var(--ctl)' || set === 'var(--ctl-main)' || (px(set) !== null && px(set) >= 40);
    if (!ok) bad.push(`${file} ${selector}: ${set}`);
  }
  assert.deepEqual(bad, []);
});

test('D1: the time and the look mark inside the transcript reach the line pitch with an invisible hit area, without moving a word', () => {
  for (const sel of ['.tx .ts::after', '.tx .tag::after']) {
    const r = RULES.edit.find((x) => x.selectors.includes(sel));
    assert.ok(r, sel);
    assert.equal(r.decls.content, "''");
    assert.equal(r.decls.position, 'absolute');
    assert.match(r.decls.inset, /^-\d+px/);
  }
  for (const sel of ['.tx .ts', '.tx .tag']) assert.equal(RULES.edit.filter((x) => x.selectors.includes(sel)).map((x) => x.decls.position).filter(Boolean).pop(), 'relative', sel);
});

test('D4: no text sits on its own background below 4.5:1 (the pause chip was faint on the well, 4.22:1)', () => {
  const bad = [];
  for (const f of FILES) for (const r of RULES[f]) {
    const fg = r.decls.color && rgb(r.decls.color);
    const bgv = r.decls['background-color'] ?? r.decls.background;
    const bg = bgv && rgb(bgv.split(/\s/)[0]);
    if (fg && bg && contrast(fg, bg) < 4.5) bad.push(`${f}: ${r.selectors.join(', ')} ${contrast(fg, bg).toFixed(2)}`);
  }
  assert.deepEqual(bad, []);
});

test('D3: a text card that waits, is being made or is paused stays readable (4.5:1 at its opacity); the picture next to it may stay faded', () => {
  const rule = RULES.make.find((r) => r.selectors.includes('.k-queued .mk-txt'));
  assert.ok(rule, 'the text card has a rule of its own, apart from the pictures');
  assert.ok(!rule.selectors.some((s) => /\bimg\b/.test(s)), 'no picture shares it');
  for (const s of ['.k-making .mk-txt', '.k-paused .mk-txt']) assert.ok(rule.selectors.includes(s), s);
  const a = Number(rule.decls.opacity);
  const white = [255, 255, 255];
  const text = mix(a, rgb('var(--ink)'), white);
  const card = mix(a, rgb('var(--yellow)'), white);
  assert.ok(contrast(text, card) >= 4.5, `text ${contrast(text, card).toFixed(2)}:1 at opacity ${a}`);
  assert.ok(a < 1, 'it still looks waiting');
});

test('D5: the border of a control is 3:1 against white, the paper, the well and the top bar (--ctl-line)', () => {
  const line = rgb('var(--ctl-line)');
  assert.ok(line, 'the token exists');
  for (const bg of ['var(--card)', 'var(--paper)', 'var(--well)', 'var(--bar)']) assert.ok(contrast(line, rgb(bg)) >= 3, `${bg} ${contrast(line, rgb(bg)).toFixed(2)}`);
});
const BORDERED = [
  ['components', '.search'], ['home', '.hm .btn:not(.y, .k)'], ['home', '.hm .prompt .in'], ['make', '.make-page .btn.q'], ['make', '.mk-onebtn'],
  ['make', '.vw-in'], ['make', '.mk-ta'], ['make', '.mk-reuse input'], ['post', '.post-page .in'], ['post', '.wn'], ['script', '.script-page .hk'],
  ['script', '.script-page .ask'], ['settings', '.set-in'], ['settings', '.set-opt'], ['settings', '.set-pick'], ['videos', '.vtab'],
];
// The cards of the Settings drawer are paper with a shadow, like the slips of Comments: no border, so they are not in the list.
test('D5: every control in the list draws its border with --ctl-line, not the light divider colours', () => {
  const bad = [];
  for (const [file, selector] of BORDERED) {
    const r = RULES[file].filter((x) => x.selectors.includes(selector) && x.media === null);
    const text = r.map((x) => `${x.decls.border ?? ''} ${x.decls['border-color'] ?? ''} ${x.decls['box-shadow'] ?? ''}`).join(' ');
    if (!text.includes('var(--ctl-line)')) bad.push(`${file} ${selector}`);
  }
  assert.deepEqual(bad, []);
});

// the hit area is read as how far it reaches beyond the mark: [top, right, bottom, left] in px (a negative inset reaches out)
const reach = (value) => { const v = value.split(/\s+/).map((x) => -Number.parseFloat(x)); return [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]]; };
test('D1: the hit areas of the time and the look mark stay inside their own line (the line is 30.5 px, the look mark 21 px, the time 22 px): they cannot take a click from the word above or below', () => {
  const tag = reach(RULES.edit.find((x) => x.selectors.includes('.tx .tag::after')).decls.inset);
  assert.ok(tag[0] <= 2 && tag[2] <= 7, `look mark reaches ${tag}`);
  assert.ok(tag[1] <= 0 && tag[3] <= 0, 'and not sideways into a word');
  const ts = reach(RULES.edit.find((x) => x.selectors.includes('.tx .ts::after')).decls.inset);
  assert.ok(ts[2] <= 4, `time reaches ${ts}`); // the wrapped line under it starts at the same left edge
  assert.ok(ts[0] <= 8, 'above the time is the 8 px gap between two sentences');
});

test('F3/D6: the long look name fits its frame on a laptop too: mixed case without letter gap on the shot frames at every width, and any tag in a frame is cut by an ellipsis at worst', () => {
  const base = (sel) => Object.assign({}, ...RULES[sel.file].filter((x) => x.media === null && x.selectors.includes(sel.s)).map((x) => x.decls));
  for (const s of ['.make-page .mk-fr .tag.t-riso', '.make-page .mk-bfr .tag.t-riso']) {
    const d = base({ file: 'make', s });
    assert.equal(d['text-transform'], 'none', s);
    assert.equal(d['letter-spacing'], '0', s);
  }
  const fr = base({ file: 'components', s: '.fr .tag' });
  assert.equal(fr['max-width'], 'calc(100% - 14px)');
  assert.equal(fr.overflow, 'hidden');
  assert.equal(fr['text-overflow'], 'ellipsis');
});
