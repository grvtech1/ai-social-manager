// App v5 P1A: the v5 styles keep the owner's rules (DESIGN.md 0b, 11): no violet, no dark surfaces (only small controls may be ink:
// the logo mark, the black button, the AI PICK tag), and no text lighter than the faint grey #615B4A unless it sits on its own
// background with readable contrast (4.5:1). Fonts come from /v2/fonts; no v2 stylesheet is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve('public/v5/css');
const FILES = ['tokens.css', 'words.css', 'openings.css', 'base.css', 'components.css', 'home.css', 'videos.css', 'post.css', 'post-details.css', 'edit.css', 'script.css', 'line-edit.css', 'make.css', 'make-ways.css', 'results.css', 'results-due.css', 'review.css', 'review-change.css', 'making.css', 'record.css', 'calendar.css', 'picture.css', 'comments.css', 'settings.css', 'films.css', 'ideas.css', 'plan.css', 'takes.css', 'effects.css', 'capsound.css', 'learned.css', 'files.css', 'script-tries.css', 'pagecard.css', 'riso-desk.css', 'pictures-make.css', 'plan-watch.css', 'check-post.css', 'find-all.css', 'brief.css', 'labels.css', 'results-draw.css', 'edit-changes.css', 'takes-lines.css', 'record-before.css', 'make-files.css', 'pictures-more.css', 'how.css', 'captions.css', 'first.css', 'over.css', 'ask.css', 'add.css', 'video-notes.css']; // UI3 Settings; P1C: the Edit screen; P1B: the Script screen; P1D: the Make screen
const FAINT = '#615B4A';
// The only selectors that may have a dark background: small controls, never a surface.
const DARK_OK = ['.btn.k', '.btn.y', '.btn.y[disabled][aria-busy="true"]', '.pick .k', '.tg.on .trk'];

const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const all = () => FILES.map(read).join('\n');

// ---- colour helpers ----
function parseColour(text) {
  const t = String(text).trim().toLowerCase();
  if (t === '#fff' || t === 'white') return [255, 255, 255];
  if (t === '#000' || t === 'black') return [0, 0, 0];
  let m = t.match(/^#([0-9a-f]{3})$/);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  m = t.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = t.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/);
  if (m) return m[4] !== undefined && Number(m[4]) < 0.5 ? null : [m[1], m[2], m[3]].map(Number); // a faint wash is not a surface colour
  return null;
}
const lum = ([r, g, b]) => {
  const ch = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function hsl([r, g, b]) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? ((G - B) / d + (G < B ? 6 : 0)) * 60 : max === G ? ((B - R) / d + 2) * 60 : ((R - G) / d + 4) * 60;
  return { h, s, l };
}
// Violet (the owner's rule): any colour with a hue of 250-330, pale ones too (the old lilac #C9B8FF counts). Greys have no hue.
const isViolet = (rgb) => { const { h, s } = hsl(rgb); return h >= 250 && h <= 330 && s >= 0.1; };

// ---- a small CSS reader: tokens and innermost rules ----
function tokens(css) {
  const map = {};
  for (const m of css.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) map[m[1]] = m[2].trim();
  return map;
}
function rules(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim().replace(/\s+/g, ' '),
    decls: Object.fromEntries(m[2].split(';').map((d) => d.split(/:(.*)/s)).filter((p) => p.length > 1).map(([k, v]) => [k.trim().toLowerCase(), v.trim()])),
  }));
}
const resolve = (value, tk) => String(value).replace(/var\(--([\w-]+)\)/g, (_, n) => tk[n] ?? '');
const coloursIn = (value) => [...String(value).matchAll(/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)|\b(?:white|black)\b/gi)].map((m) => parseColour(m[0])).filter(Boolean);
const bgOf = (rule, tk) => coloursIn(resolve(rule.decls['background-color'] ?? rule.decls.background ?? '', tk))[0] ?? null;

test('the v5 stylesheets exist', () => {
  for (const f of FILES) assert.ok(fs.existsSync(path.join(DIR, f)), f);
});

test('the v5 shell links every stylesheet of the list, once, and no other v5 stylesheet', () => {
  const shell = fs.readFileSync(path.resolve('public/v5/index.html'), 'utf8');
  const linked = [...shell.matchAll(/<link rel="stylesheet" href="\/v5\/css\/([\w.-]+)">/g)].map((m) => m[1]);
  assert.deepEqual([...linked].sort(), [...FILES].sort());
});

// A style whose class nobody has does nothing, and nothing says so: How it looks was without its frame and its small prints that way.
test('every class the styles name is in the code, or is put together there from its first part', () => {
  const code = ['public/v5', 'public/v2'].flatMap((dir) => fs.readdirSync(path.resolve(dir), { recursive: true }).filter((f) => /\.(?:js|html)$/.test(f)).map((f) => fs.readFileSync(path.resolve(dir, f), 'utf8'))).join('\n');
  const words = new Set(code.match(/[\w-]+/g));
  const starts = new Set([...code.matchAll(/([\w-]+)\$\{/g)].map((m) => m[1])); // "is-${state}", "c${n}"
  const known = (name) => words.has(name) || [...name].some((_, i) => (name[i - 1] === '-' || /^\d+$/.test(name.slice(i))) && starts.has(name.slice(0, i)));
  const lost = FILES.flatMap((f) => [...new Set(rules(read(f)).flatMap((r) => [...r.selector.matchAll(/\.([a-z_][\w-]*)/gi)].map((m) => m[1])))].filter((name) => !known(name)).map((name) => `${f}: .${name}`));
  assert.deepEqual(lost, []);
});

test('no violet anywhere, pale lilac included (the Text card is the v5 yellow)', () => {
  const css = all();
  assert.doesNotMatch(css, /\b(?:violet|purple|indigo|magenta)\b/i);
  const hits = [...css.matchAll(/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)/gi)].filter((m) => { const c = parseColour(m[0]); return c && isViolet(c); }).map((m) => m[0]);
  assert.deepEqual(hits, []);
  assert.equal(isViolet(parseColour('#8B5CF6')), true, 'the detector catches violet');
  assert.equal(isViolet(parseColour('#C9B8FF')), true, 'pale lilac is violet too');
  assert.equal(isViolet(parseColour('#FFE14D')), false, 'the v5 yellow is not');
  assert.doesNotMatch(css, /lilac/i, 'no lilac token or use');
});

test('the Text card sample on Home is yellow like the Edit screen, and its highlighted word still reads on it', () => {
  const css = read('components.css');
  const tk = tokens(read('tokens.css'));
  const rule = (sel) => rules(css).find((r) => r.selector === sel);
  for (const sel of ['.t-text', '.txtcard']) assert.equal(rule(sel)?.decls['background-color'] ?? rule(sel)?.decls.background, 'var(--yellow)', sel);
  const mark = rule('.txtcard mark');
  assert.ok(mark, 'the highlighted word has its own look on yellow');
  const bg = parseColour(resolve(mark.decls.background ?? mark.decls['background-color'] ?? '', tk));
  assert.ok(bg && contrast(bg, parseColour(tk.yellow)) > 1, 'a different shade from the yellow card');
  assert.ok(contrast(parseColour(tk.ink), bg) >= 4.5, 'ink text reads on it');
});

test('a disabled main button looks unavailable, but one that is busy (disabled + aria-busy) stays black, still, with the default cursor', () => {
  const css = read('components.css');
  const rule = (sel) => rules(css).find((r) => r.selector.split(',').map((s) => s.trim()).includes(sel));
  const off = rule('.btn.y[disabled]');
  assert.ok(off, 'a disabled .btn.y is covered by the disabled look, or its own rule would keep it black');
  assert.equal(off.decls.background, 'var(--well)');
  const busy = rule('.btn.y[disabled][aria-busy="true"]');
  assert.ok(busy, 'a busy main button has its own rule');
  assert.equal(busy.decls.background, 'var(--ink)', 'busy stays black');
  assert.equal(busy.decls.cursor, 'default');
  assert.equal(busy.decls.transform, 'none', 'no hover lift');
});

test('no dark backgrounds: only the black buttons, the AI PICK tag and the On switch track may be ink', () => {
  const css = all();
  const tk = tokens(css);
  const hits = [];
  for (const r of rules(css)) {
    for (const prop of ['background', 'background-color', 'background-image']) {
      if (!r.decls[prop]) continue;
      const dark = coloursIn(resolve(r.decls[prop], tk)).some((c) => lum(c) < 0.1);
      if (dark && !r.selector.split(',').every((s) => DARK_OK.includes(s.trim()))) hits.push(`${r.selector} { ${prop}: ${r.decls[prop]} }`);
    }
  }
  assert.deepEqual(hits, []);
  const surfaces = rules(css).filter((r) => /^(?:html|body|\.top|\.wrap|\.vc|\.prompt|\.lk|\.band)$/.test(r.selector));
  assert.ok(surfaces.length >= 5, 'the page surfaces are styled');
});

test(`no text lighter than ${FAINT}, unless it sits on its own background with 4.5:1 contrast`, () => {
  const css = all();
  const tk = tokens(css);
  const limit = lum(parseColour(FAINT));
  const list = rules(css);
  const darkBg = (selector) => {
    const owner = DARK_OK.filter((d) => selector === d || selector.startsWith(`${d} `)).sort((a, b) => b.length - a.length)[0];
    const rule = owner && list.find((r) => r.selector === owner);
    return rule ? bgOf(rule, tk) : null;
  };
  const hits = [];
  for (const r of list) {
    if (!r.decls.color) continue;
    const [text] = coloursIn(resolve(r.decls.color, tk));
    if (!text || lum(text) <= limit) continue;
    const bg = bgOf(r, tk) ?? darkBg(r.selector);
    if (!bg || contrast(text, bg) < 4.5) hits.push(`${r.selector} { color: ${r.decls.color} }${bg ? ` on ${JSON.stringify(bg)} = ${contrast(text, bg).toFixed(2)}` : ''}`);
  }
  assert.deepEqual(hits, []);
  assert.equal(tk.faint?.toUpperCase(), FAINT, 'the faint token is the agreed grey');
});

test('fonts come from /v2/fonts (files that exist); no v2 stylesheet and no web font', () => {
  const css = all();
  const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]);
  const fonts = urls.filter((u) => u.endsWith('.woff2'));
  assert.ok(fonts.length >= 3);
  for (const u of fonts) {
    assert.match(u, /^\.\.\/\.\.\/v2\/fonts\//);
    assert.ok(fs.existsSync(path.resolve(DIR, u)), u);
  }
  assert.ok(!urls.some((u) => /^https?:|^\/\//.test(u)), 'no web font or remote picture');
  assert.doesNotMatch(css, /@import/);
  for (const u of urls.filter((x) => x.startsWith('../'))) assert.ok(fs.existsSync(path.resolve(DIR, u)), u);
  // A relative address keeps the /b/<hash> start of its style sheet, so the browser keeps the picture too. (/fonts/ is not served under /b/.)
  assert.deepEqual(urls.filter((u) => /^\/(v5|v2|js)\//.test(u)), [], 'write it relative');
});

// ---- phones (390 px): videos as rows and 2 looks per row, stacked banners and heads, no Ctrl K hint ----
test('a phone media query lays out Home for 390 px', () => {
  const blocks = [];
  for (const f of FILES) {
    const css = read(f);
    for (const m of css.matchAll(/@media\s*\(max-width:\s*[56]\d\dpx\)\s*\{/g)) {
      const open = m.index + m[0].length - 1;
      let depth = 0;
      let end = open;
      for (; end < css.length; end += 1) {
        if (css[end] === '{') depth += 1;
        if (css[end] === '}') { depth -= 1; if (depth === 0) break; }
      }
      blocks.push(css.slice(open + 1, end));
    }
  }
  assert.ok(blocks.length > 0, 'a phone breakpoint (max-width 500-699px) exists');
  const phone = Object.fromEntries(rules(blocks.join('\n')).map((r) => [r.selector, r.decls]));
  assert.equal(phone['.vname']?.['grid-column'], '2 / -1', 'a video is a row: its title has the full width');
  assert.equal(phone['.vl']?.['grid-row'], '2', 'and its action is on the line of its state');
  assert.match(phone['.looks']?.['grid-template-columns'] ?? '', /^repeat\(2,/, 'the looks are 2 columns');
  assert.equal(phone['.kbd']?.display, 'none', 'the Ctrl K hint is hidden');
  assert.ok(phone['.band-row .fix'], 'the fix text has its own phone rule');
  assert.match(phone['.band-row']?.display ?? '', /grid|block/, 'the banner stacks message and fix');
  assert.equal(phone['h2.sec']?.['flex-direction'], 'column', 'the section head stacks its note');
  assert.equal(phone['.search']?.width, '44px', 'the search is a tap-sized button until it is used');
  const used = phone['.search:focus-within, .search:has(input:not(:placeholder-shown))'];
  assert.deepEqual([used?.position, used?.order, used?.flex], [undefined, '1', '1 0 100%'], 'then it takes a row of its own: it never lies over the setup chip');
  assert.ok(phone['.queue li'] && phone['.wk:not(:empty)'] && phone['.hnow:not(.solo)'], 'the card, the week and the list have a phone rule');
});

test('the On/Off switch follows the approved mock: On = ink track with a yellow knob on the right, Off = light grey track with a white knob on the left', () => {
  const css = all();
  const tk = tokens(css);
  const list = rules(css);
  const decl = (selector, prop) => {
    const r = list.find((x) => x.selector === selector);
    return r ? resolve(r.decls[prop] ?? '', tk).toLowerCase() : '';
  };
  assert.equal(decl('.tg.on .trk', 'background'), '#16140f', 'On: the track is ink');
  assert.equal(decl('.tg.on .trk::after', 'background'), '#f7df2e', 'On: the knob is yellow');
  assert.ok(decl('.tg.on .trk::after', 'right'), 'On: the knob sits on the right');
  assert.ok(decl('.tg .trk', 'background'), 'Off: the track has its own light colour');
  assert.ok(lum(parseColour(decl('.tg .trk', 'background'))) > 0.5, 'Off: the track is light grey');
  assert.equal(decl('.tg .trk::after', 'background'), '#fff', 'Off: the knob is white');
  assert.ok(decl('.tg .trk::after', 'left'), 'Off: the knob sits on the left');
  assert.ok(!/ffe14d/.test(decl('.tg.on', 'background')), 'the whole switch is no longer a yellow pill');
  assert.equal(decl('.tg .trk::after', 'content'), "''", 'the knob is drawn: a pseudo-element without content is not shown');
});

// UI3 Settings fix round (B-b2): the sticky Save bar must not hide the control that has focus (WCAG 2.2 "focus not obscured"), and it must stay small.
// Only the browser can measure it (the lead's driver does); these hold the rules that make it work.
test('Settings: the page scrolls a focused control clear of the sticky bar (scroll-padding-bottom on the scroller), more on a phone', () => {
  const css = read('settings.css');
  const rem = (re) => Number(re.exec(css)?.[1] ?? 0);
  const base = rem(/html:has\(\.set-page\)\s*\{[^}]*scroll-padding-bottom:\s*([\d.]+)rem/);
  assert.ok(base >= 7, `desktop: at least the bar's height and a margin (found ${base}rem)`);
  const phone = /@media \(max-width: 640px\)\s*\{[\s\S]*?html:has\(\.set-page\)\s*\{[^}]*scroll-padding-bottom:\s*([\d.]+)rem/.exec(css);
  assert.ok(phone && Number(phone[1]) >= 12, 'phone: the bar wraps to more rows, so more room');
  assert.match(css, /\.set-page\s*\{[^}]*padding-bottom:\s*\d+px/, 'the last card can scroll clear of the bar');
});

test('Settings: the status line sits inside the bar under the buttons (full width, small), and alone it is one quiet line that is not sticky', () => {
  const css = read('settings.css');
  assert.match(css, /\.set-savebar \.set-status\s*\{[^}]*flex:\s*1 0 100%/, 'a row of its own under the buttons');
  assert.match(css, /\.set-savebar \.set-status\s*\{[^}]*margin:\s*0/);
  assert.match(css, /\.set-bar > \.set-status\s*\{[^}]*font-size:\s*13px/, 'alone: one small line');
  assert.doesNotMatch(css, /\.set-status\s*\{[^}]*margin-bottom:\s*8px/, 'no extra strip above the bar');
  assert.match(css, /\.set-bar\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/);
});

test('Settings: the line that says a switch changes every video is quiet', () => {
  const css = read('settings.css');
  assert.match(css, /\.set-all\s*\{/);
});

// The dock of the chosen sentence (speed, looks, Compare takes) sits inside the transcript box: its rows wrap and it may shrink, so it can never make the Edit page scroll
// sideways (a long sentence used to make the old picker 469 px wide on a 390 px phone). Only the browser can measure it (test/v5-edit-browser.test.js); this holds the rules.
test('Edit: two columns above 1100px with the left one (player, its side) staying in view while the words scroll; one column under it, in the order player, words, side', () => {
  const css = read('edit.css');
  const top = rules(css);
  const grid = top.find((r) => r.selector === '.egrid');
  assert.match(grid?.decls['grid-template-columns'] ?? '', /^270px minmax\(0, 1fr\)$/, 'two columns, not three');
  const left = top.find((r) => r.selector === '.eleft')?.decls ?? {};
  assert.equal(left.position, 'sticky');
  assert.match(left['max-height'] ?? '', /100vh/, 'a tall left column scrolls inside itself');
  assert.equal(left['overflow-y'], 'auto');
  const small = rules(mediaBlock(css, '@media (max-width: 1100px)'));
  const one = (sel) => small.find((r) => r.selector === sel)?.decls ?? {};
  assert.equal(one('.eleft').display, 'contents');
  assert.equal(one('.egrid').display, 'flex');
  assert.ok(Number(one('.epv').order) < Number(one('.edoc').order) && Number(one('.edoc').order) < Number(one('.eside').order), 'visual order: player, words, side');
});

test('Edit: the dock and the rest of the transcript box can shrink, and so can what stands over a sentence, however long the name of the file', () => {
  const list = rules(read('edit.css'));
  const dock = list.find((r) => r.selector === '.tx .edock');
  const over = rules(read('over.css'));
  const grid = list.find((r) => r.selector === '.egrid');
  assert.equal(dock?.decls['min-width'], '0');
  for (const sel of ['.ov-row', '.ov-there', '.ov-old']) assert.equal(over.find((r) => r.selector === sel)?.decls['min-width'], '0', sel);
  assert.match(grid?.decls['grid-template-columns'] ?? '', /minmax\(0, 1fr\)/, 'the transcript column may shrink');
  assert.ok(list.some((r) => r.selector === '.edoc' && r.decls['min-width'] === '0'));
});

// The top bar had three rows on a phone and its links sat on the brand words below about 430 px. The five places have a row of their own that they share
// evenly (test/v5-shell-browser.test.js measures it from 320 px up).
test('Top bar: on a narrow screen the five places share one full row under the brand, each at least 44 px high', () => {
  const css = read('components.css');
  const nav = (sel) => rules(mediaBlock(css, '@media (max-width: 860px)')).find((r) => r.selector === sel)?.decls ?? {};
  assert.equal(nav('.top')['flex-wrap'], 'wrap');
  assert.equal(nav('.nav').flex, '1 0 100%');
  assert.equal(nav('.nav a').flex, '1 1 auto');
  assert.equal(rules(css).find((r) => r.selector === '.nav a').decls['min-height'], '44px');
});

// UI3 Settings fix round (C1 review, item 3): at 320 px a long button label or a long name must not make the page scroll sideways. `.btn` is nowrap (a button
// as wide as its label), so on a phone the Accounts and Keys buttons wrap their label, and the text of these cards breaks inside a long word or address.
function mediaBlock(css, query) {
  const at = css.indexOf(query);
  assert.ok(at >= 0, query);
  const open = css.indexOf('{', at);
  let depth = 0;
  let end = open;
  for (; end < css.length; end += 1) {
    if (css[end] === '{') depth += 1;
    if (css[end] === '}') { depth -= 1; if (depth === 0) break; }
  }
  return css.slice(open + 1, end);
}
const selectorsOf = (rule) => rule.selector.split(',').map((x) => x.trim());

test('Settings: on a phone the Accounts and Keys buttons wrap their label (no nowrap, a tap-sized minimum height), so no label is wider than 320 px', () => {
  const css = read('settings.css');
  const phone = rules(mediaBlock(css, '@media (max-width: 640px)'));
  const wrap = phone.find((r) => selectorsOf(r).includes('.acc-act .btn'));
  assert.ok(wrap, 'a phone rule for the buttons of the group');
  assert.equal(wrap.decls['white-space'], 'normal');
  assert.equal(wrap.decls.height, 'auto');
  assert.equal(wrap.decls['min-height'], '44px');
  assert.equal(wrap.decls['text-align'], 'left');
  for (const sel of ['.acc-confirm .btn', '.acc-token .btn', '.acc-code .btn', '.acc-msg .btn', '.acc-state .btn', '.acc-device .btn']) assert.ok(selectorsOf(wrap).includes(sel), sel);
  assert.match(read('components.css'), /\.btn\s*\{[^}]*white-space:\s*nowrap/, 'the reason: a plain button never wraps');
});

test('Settings: the text of the Accounts and Keys cards (messages, steps, the pairing code and address, names, hints) breaks inside a long word and may shrink', () => {
  const list = rules(read('settings.css'));
  const find = (sel) => list.find((r) => selectorsOf(r).includes(sel) && r.decls['overflow-wrap'] === 'anywhere');
  for (const sel of ['.acc-code p', '.acc-steps li span', '.acc-msg', '.acc-state', '.acc-rows li', '.acc-line', '.acc-dev-text', '.key-text', '.acc-code-big']) {
    const rule = find(sel);
    assert.ok(rule, sel + ' breaks long words');
    if (sel !== '.acc-line' && sel !== '.acc-code-big') assert.equal(rule.decls['min-width'], '0', sel + ' may shrink inside its row');
  }
});

// A lost closing brace (a merge did that) puts every later rule inside the block before it: the rules then work only at that width, and no rule test notices.
test('every v5 stylesheet closes every block it opens', () => {
  const dir = new URL('../public/v5/css/', import.meta.url);
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.css'));
  assert.ok(files.includes('settings.css'));
  for (const name of files) {
    const css = fs.readFileSync(new URL(name, dir), 'utf8').replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, '');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, `${name}: a block is closed that was never opened`);
    }
    assert.equal(depth, 0, `${name}: a block is never closed`);
  }
});

test('a button that is off with aria-disabled looks like a disabled one; one that is at work (aria-busy) keeps its look', () => {
  const sels = rules(read('components.css')).find((r) => r.selector.split(',').map((s) => s.trim()).includes('.btn[disabled]'))?.selector;
  assert.ok(sels?.split(',').map((s) => s.trim()).includes('.btn[aria-disabled="true"]:not([aria-busy="true"])'), sels);
});

// All style files are on the page together, so a bare class of one screen reaches every screen: the folded rows of Post once took the layout of
// Home's button row, because both were called .prow (25 Dec).
test('no class is styled bare (.name { }) by the files of two screens', () => {
  const dir = new URL('../public/v5/css/', import.meta.url);
  const shared = ['tokens.css', 'base.css', 'components.css'];
  const owners = new Map();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.css') && !shared.includes(f))) {
    const css = fs.readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, list] of css.matchAll(/([^{}]+)\{/g)) {
      for (const one of list.split(',').map((s) => s.trim())) {
        if (/^\.[\w-]+$/.test(one)) owners.set(one, new Set([...(owners.get(one) ?? []), file]));
      }
    }
  }
  assert.ok(owners.size > 100, `read ${owners.size} classes`);
  assert.deepEqual([...owners].filter(([, files]) => files.size > 1).map(([name, files]) => `${name}: ${[...files].join(', ')}`), []);
});

// UI3 step 8 S4: the reset in base.css (`* { margin: 0 }`) removes a dialog's own auto margin, so a modal dialog sat in the top left corner. One shared rule centres every v5 dialog.
test('every v5 dialog is centred by one shared rule in base.css (the reset must not leave it in a corner)', () => {
  const base = read('base.css');
  const rule = [...base.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.split(',').map((x) => x.trim()).includes('dialog'));
  assert.ok(rule, 'a `dialog` rule in base.css');
  assert.match(rule[2], /margin\s*:\s*auto/);
});
