// R4-V2 F3: the v2 shell reuses a few v1 class names (.topbar, .brand, .btn, .pill, .dot, .toasts) and v1 sheets load in a lower
// layer. These checks keep v1 from leaking into the shell: every property v1 sets on those classes is set again by v2 IN THE
// WIDTHS WHERE THE ELEMENT SHOWS, the inactive top bar and nav are display:none (never visibility/opacity), [hidden] always hides,
// #view shows no focus ring when script focuses it, a printed shot sheet carries no v2 chrome, and the fix-round items
// (root font size, forced colours, scroll padding, bar heights, display leading). Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cssFiles, parseRules, declarations, selectors, customProps } from './v2-css-util.mjs';

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PHONE = '@media (max-width: 47.99rem)';
// every v1 sheet, not only app.css
const v1 = fs.readdirSync(path.join(ROOT, 'public', 'css')).filter((f) => f.endsWith('.css')).flatMap((f) => parseRules(read(`public/css/${f}`)));
const v2 = cssFiles().filter((f) => f.file !== 'tokens.css').flatMap((f) => parseRules(f.text).filter((r) => !r.sel.startsWith('@')).map((r) => ({ ...r, file: f.file })));
const decl = (r) => declarations(r.body).map((d) => d.prop);

const covers = (declared, p) => declared.some((d) => p === d || p.startsWith(`${d}-`) || (d === 'font' && /^(?:font|line-height)/.test(p)) || (d === 'flex' && p.startsWith('flex-')));

// v1sel: exact v1 selector (base context); v2match: which v2 selectors are "the v2 version"; shows: the width contexts where the
// element is displayed. 'all' = every width, so v2 must set the property in a rule with NO media query; 'phone' = below 48rem,
// so a base rule or a phone rule counts. A property moved into a media query that does not cover the width fails.
const GUARDS = [
  { v1sel: '.topbar', v2match: /\.topbar(?![\w-])(?!\s+\.)/, shows: 'phone' },
  { v1sel: '.topbar .brand', v2match: /\.brand(?![\w-])(?!\s+em)/, shows: 'all' },
  { v1sel: '.btn', v2match: /\.btn(?![\w-])(?![.:\[])/, shows: 'all' },
  { v1sel: '.pill', v2match: /\.pill(?![\w-])/, shows: 'phone' },
  { v1sel: '.dot', v2match: /\.dot(?![\w-])/, shows: 'all' },
  { v1sel: '.toasts', v2match: /\.toasts(?![\w-])/, shows: 'all' },
];
// Properties v1 sets that v2 deliberately does not need (the value would be the same or has no effect).
const NOT_NEEDED = { '.topbar .brand': ['flex-shrink'], '.toasts': ['flex-direction'] };
// a class named only inside :where() / :is() is a scope, not the thing being styled
const subject = (s) => s.replace(/:(?:where|is|not)\([^)]*\)/g, '');

/** Properties v2 sets for a guard in the width context: base-only rules for 'all', base + phone rules for 'phone'. */
export function v2Props(g, rules = v2) {
  const ok = (at) => at === '' || (g.shows === 'phone' && at === PHONE);
  return rules.filter((r) => ok(r.at) && selectors(r.sel).some((s) => g.v2match.test(subject(s)))).flatMap(decl);
}

for (const g of GUARDS) {
  test(`every property v1 sets on ${g.v1sel} (any v1 sheet) is also set by a v2 rule where it shows (${g.shows})`, () => {
    const rules = v1.filter((r) => r.sel === g.v1sel && r.at === '');
    assert.ok(rules.length > 0, `${g.v1sel} exists in the v1 sheets`);
    const mine = v2Props(g);
    const missing = [...new Set(rules.flatMap(decl))].filter((p) => !covers(mine, p) && !(NOT_NEEDED[g.v1sel] ?? []).includes(p));
    assert.deepEqual(missing, [], `v1 ${g.v1sel} sets ${missing.join(', ')} that no v2 rule overrides ${g.shows === 'all' ? 'at every width' : 'on the phone'}`);
  });
}

test('the guard is width-aware: a base .toasts rule moved into a never-matching media query is caught', () => {
  const toasts = GUARDS.find((g) => g.v1sel === '.toasts');
  const moved = v2.map((r) => (r.at === '' && /\.toasts(?![\w-])/.test(r.sel) ? { ...r, at: '@media (min-width: 200rem)' } : r));
  const base = [...new Set(v1.filter((r) => r.sel === '.toasts' && r.at === '').flatMap(decl))].filter((p) => !(NOT_NEEDED['.toasts'] ?? []).includes(p));
  assert.deepEqual(base.filter((p) => !covers(v2Props(toasts), p)), [], 'intact: covered');
  assert.ok(base.filter((p) => !covers(v2Props(toasts, moved), p)).length > 0, 'moved: the guard reports missing properties');
});

test('the v2 phone .topbar sets display explicitly, and so does the default one (v1 hides .topbar at 720 px; v2 shows it to 767 px)', () => {
  const rules = parseRules(read('public/v2/css/layout.css'));
  const base = rules.find((r) => r.at === '' && selectors(r.sel).includes('.topbar'));
  const phone = rules.find((r) => r.at === PHONE && r.sel === '.topbar');
  assert.ok(base && declarations(base.body).some((d) => d.prop === 'display' && d.value === 'none'));
  assert.ok(phone && declarations(phone.body).some((d) => d.prop === 'display' && d.value === 'flex'));
  for (const p of ['position', 'top', 'border', 'border-bottom']) assert.ok(declarations(phone.body).some((d) => d.prop === p), `phone .topbar sets ${p}`);
});

test('only one top bar and one Main nav are displayed at any width: display:none, never visibility or opacity', () => {
  const rules = parseRules(read('public/v2/css/layout.css'));
  const tabHidden = rules.find((r) => r.at === PHONE && r.sel === '.tabbar');
  assert.ok(tabHidden && declarations(tabHidden.body).some((d) => d.prop === 'display' && d.value === 'none !important'), '.tabbar is display:none !important on the phone');
  const bad = v2.filter((r) => selectors(r.sel).some((s) => /\.(?:tabbar|topbar|bottomnav)(?![\w-])/.test(s)))
    .filter((r) => declarations(r.body).some((d) => d.prop === 'visibility' || d.prop === 'opacity'));
  assert.deepEqual(bad.map((r) => `${r.file}: ${r.sel}`), []);
  const routeHide = rules.find((r) => /data-route="edit"/.test(r.sel) && /\.tabbar/.test(r.sel));
  assert.ok(routeHide && declarations(routeHide.body).some((d) => d.prop === 'display' && d.value === 'none !important'), 'the editor and recording routes hide every bar');
});

test('[hidden] hides with !important in the lowest layer, above every component display rule', () => {
  const r = parseRules(read('public/v2/css/reset.css')).find((x) => x.sel === '[hidden]');
  assert.ok(r && declarations(r.body).some((d) => d.prop === 'display' && d.value === 'none !important'));
  assert.match(read('public/v2/css/v2.css'), /@import url\('\.\/reset\.css'\) layer\(reset\)/);
});

test('#view and the page heading take focus from script without a ring (X8); other tabindex="-1" items keep theirs', () => {
  const r = parseRules(read('public/v2/css/base.css')).find((x) => selectors(x.sel).includes('#view:focus-visible'));
  assert.ok(r && declarations(r.body).some((d) => d.prop === 'outline' && d.value === 'none'));
  assert.ok(selectors(r.sel).includes('h1[tabindex="-1"]:focus-visible'));
  assert.ok(!selectors(r.sel).some((s) => s === '[tabindex="-1"]:focus-visible'), 'a bare [tabindex="-1"] rule would hide the ring of roving-tabindex items');
});

test('print: the shot sheet prints without the v2 chrome', () => {
  const r = parseRules(read('public/v2/css/layout.css')).find((x) => x.at === '@media print');
  assert.ok(r, 'a print rule exists');
  assert.match(r.sel, /body:has\(\.shotsheet\)/);
  for (const c of ['.app', '.tabbar', '.topbar', '.bottomnav', '.skip']) assert.ok(r.sel.includes(c), `${c} is hidden`);
  assert.ok(declarations(r.body).some((d) => d.prop === 'display' && d.value === 'none !important'));
});

// ---- fix round ----
test('H2: base.css resets the root font size to 100% (v1 sets 15px); no other v2 sheet sets a root font size', () => {
  const base = parseRules(read('public/v2/css/base.css'));
  const html = base.filter((r) => r.at === '' && selectors(r.sel).includes('html'));
  assert.ok(html.some((r) => declarations(r.body).some((d) => d.prop === 'font-size' && d.value === '100%')), 'html { font-size: 100% } in base.css');
  const rootSel = (s) => /^(?:html|:root(?:\[[^\]]*\])*)$/.test(s.trim());
  const others = v2.filter((r) => r.file !== 'base.css' && selectors(r.sel).some(rootSel) && declarations(r.body).some((d) => d.prop === 'font-size' || d.prop === 'font'));
  assert.deepEqual(others.map((r) => `${r.file}: ${r.sel}`), []);
  assert.ok(!/(?:^|[^-\w])font-size\s*:/.test(read('public/v2/css/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')), 'tokens.css sets no font-size');
});

test('M4: forced-colors keeps "you are here" visible (tab bar, bottom pill, rows, options, segments, YOU count, system dot)', () => {
  const blocks = parseRules(read('public/v2/css/looks/reelpop.css')).filter((r) => r.at === '@media (forced-colors: active)');
  assert.ok(blocks.length > 0, 'a forced-colors block exists in the look file');
  const text = blocks.map((b) => b.sel).join(' | ');
  for (const needle of ['.tabbar .nav a[aria-current="page"]', '.bottomnav [aria-current="page"] .pill', '.vrow[aria-current="true"]', '.opt', '.seg', '.count.c-you', '.sys .dot']) {
    assert.ok(text.includes(needle), `forced-colors rule for ${needle}`);
  }
  // forced colours replaces author colours: a colour used here must be a system colour
  for (const b of blocks) {
    for (const d of declarations(b.body).filter((x) => /^(?:border(?:-color)?|outline(?:-color)?)$/.test(x.prop))) assert.match(d.value, /Highlight|CanvasText|ButtonText|LinkText|Canvas/, `${b.sel} { ${d.prop}: ${d.value} } uses a system colour`);
  }
});

test('M5: from 48rem up the sticky tab bar is allowed for in scroll-padding-top (tokens only)', () => {
  const r = parseRules(read('public/v2/css/layout.css')).find((x) => x.at === '' && selectors(x.sel).includes('html'));
  const d = r && declarations(r.body).find((x) => x.prop === 'scroll-padding-top');
  assert.ok(d, 'html { scroll-padding-top } at the base');
  assert.match(d.value, /var\(--pp-tabbar-h\)/);
});

test('M6: bars grow with text (min-height, rem tokens) so 200 percent text zoom cannot clip them; #view reads the same tokens', () => {
  const tokens = parseRules(read('public/v2/css/tokens.css')).filter((r) => r.sel === ':root[data-look="reelpop"]' && r.at === '');
  const t = Object.assign({}, ...tokens.map((r) => customProps(r.body)));
  for (const n of ['--pp-tabbar-h', '--pp-topbar-h', '--pp-bottomnav-h']) assert.match(t[n], /^[\d.]+rem$/, `${n} is in rem`);
  const bars = v2.filter((r) => selectors(r.sel).some((s) => /^(?:\.topbar|\.bottomnav|\.tabbar|:root\[data-look="reelpop"\] \.tabbar)$/.test(s)));
  assert.ok(bars.length >= 3);
  for (const r of bars) {
    const ds = declarations(r.body);
    const h = ds.find((d) => d.prop === 'height');
    assert.ok(!h || h.value === 'auto', `${r.sel}: no fixed height`);
  }
  const layout = parseRules(read('public/v2/css/layout.css'));
  const phone = (sel) => layout.find((r) => r.at === PHONE && r.sel === sel);
  assert.ok(declarations(phone('.topbar').body).some((d) => d.prop === 'min-height'));
  assert.ok(declarations(phone('.bottomnav').body).some((d) => d.prop === 'min-height'));
  assert.ok(declarations(phone('#view').body).some((d) => d.prop === 'padding' && d.value.includes('--pp-bottomnav-h')));
});

test('L8: the current gear keeps its highlight on hover', () => {
  assert.ok(v2.some((r) => selectors(r.sel).some((s) => s.endsWith('.gear[aria-current="page"]:hover'))));
});

test('L5: display titles get a leading of at least 1.2 (Devanagari matras), set by a token', () => {
  const t = Object.assign({}, ...parseRules(read('public/v2/css/tokens.css')).filter((r) => r.sel === ':root[data-look="reelpop"]' && r.at === '').map((r) => customProps(r.body)));
  assert.ok(parseFloat(t['--pp-leading-display']) >= 1.2, '--pp-leading-display >= 1.2');
  const hero = v2.filter((r) => selectors(r.sel).some((s) => s.endsWith('.hero-title')));
  assert.ok(hero.length >= 1);
  for (const r of hero) assert.ok(declarations(r.body).filter((d) => d.prop === 'line-height').every((d) => d.value === 'var(--pp-leading-display)'), `${r.at} ${r.sel}`);
});

// WCAG 1.4.1: between 48rem and 63.99rem the system pill text is hidden, so the dot is the only status. Its shape must differ
// without colour at every width (running round, paused square, stopped diamond), not only in forced-colors mode.
test('A11Y: the system dot shows paused (square) and stopped (diamond) as shapes outside the forced-colors block', () => {
  const rules = parseRules(read('public/v2/css/looks/reelpop.css'));
  const base = (state) => rules.find((r) => r.at === '' && selectors(r.sel).includes(`:root[data-look="reelpop"] .sys[data-state="${state}"] .dot`));
  const has = (r, prop, re) => declarations(r.body).some((d) => d.prop === prop && re.test(d.value));
  const paused = base('paused');
  const stopped = base('stopped');
  assert.ok(paused && has(paused, 'border-radius', /^0$/), 'paused: square, outside any media query');
  assert.ok(stopped && has(stopped, 'clip-path', /^polygon\(/), 'stopped: diamond, outside any media query');
  assert.ok(has(stopped, 'border-radius', /^0$/));
  const dot = rules.find((r) => r.at === '' && selectors(r.sel).includes(':root[data-look="reelpop"] .sys .dot'));
  assert.ok(dot && has(dot, 'border-radius', /^50%$/), 'running stays round');
  assert.ok(rules.some((r) => r.at === '@media (forced-colors: active)' && r.sel.includes('.sys .dot')), 'the forced-colors cues stay');
});

// v1 sticky offsets read --topbar-h (60px): the bridge points it at the v2 bar that is really there
test('L6: the bridge sets --topbar-h per width: tab bar from 48rem, phone top bar below, 0rem on the edit and record routes', () => {
  const rules = parseRules(read('public/v2/css/bridge.css'));
  const val = (at, sel) => {
    return rules.filter((x) => x.at === at && selectors(x.sel).includes(sel)).flatMap((x) => declarations(x.body)).find((d) => d.prop === '--topbar-h')?.value;
  };
  assert.equal(val('', ':root[data-ds="2"]'), 'var(--pp-tabbar-h)');
  assert.equal(val(PHONE, ':root[data-ds="2"]'), 'var(--pp-topbar-h)');
  assert.equal(val('', ':root[data-ds="2"][data-route="edit"]'), '0rem');
  assert.equal(val('', ':root[data-ds="2"][data-route="record"]'), '0rem');
});
