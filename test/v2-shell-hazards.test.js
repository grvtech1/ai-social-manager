// R4-V2 F3: the v2 shell reuses a few v1 class names (.topbar, .brand, .btn, .pill, .dot, .toasts) and v1 sheets load in a lower
// layer. These checks keep v1 from leaking into the shell: every property v1 sets on those classes is set again by v2, the inactive
// top bar and nav are display:none (never visibility/opacity), [hidden] always hides, #view shows no focus ring when script focuses it,
// and a printed shot sheet carries no v2 chrome. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cssFiles, parseRules, declarations, selectors } from './v2-css-util.mjs';

const v1 = parseRules(fs.readFileSync(path.join(ROOT, 'public', 'css', 'app.css'), 'utf8'));
const v2 = cssFiles().filter((f) => f.file !== 'tokens.css').flatMap((f) => parseRules(f.text).filter((r) => !r.sel.startsWith('@')).map((r) => ({ ...r, file: f.file })));
const decl = (r) => declarations(r.body).map((d) => d.prop);

const covers = (declared, p) => declared.some((d) => p === d || p.startsWith(`${d}-`) || (d === 'font' && /^(?:font|line-height)/.test(p)) || (d === 'flex' && p.startsWith('flex-')));

// v1 rule (exact selector, outside media) -> a test on which v2 rules count as "the v2 version of that class"
const GUARDS = [
  { v1sel: '.topbar', v2match: /\.topbar(?![\w-])(?!\s+\.)/ },
  { v1sel: '.topbar .brand', v2match: /\.brand(?![\w-])(?!\s+em)/ },
  { v1sel: '.btn', v2match: /\.btn(?![\w-])(?![.:\[])/ },
  { v1sel: '.pill', v2match: /\.pill(?![\w-])/ },
  { v1sel: '.dot', v2match: /\.dot(?![\w-])/ },
  { v1sel: '.toasts', v2match: /\.toasts(?![\w-])/ },
];
// Properties v1 sets that v2 deliberately does not need (the value would be the same or has no effect).
const NOT_NEEDED = { '.topbar .brand': ['flex-shrink'], '.toasts': ['flex-direction'] };

for (const g of GUARDS) {
  test(`every property v1 sets on ${g.v1sel} is also set by a v2 rule`, () => {
    const rule = v1.find((r) => r.sel === g.v1sel && r.at === '');
    assert.ok(rule, `${g.v1sel} exists in app.css`);
    // a class named only inside :where() / :is() is a scope, not the thing being styled
    const subject = (s) => s.replace(/:(?:where|is|not)\([^)]*\)/g, '');
    const mine = v2.filter((r) => selectors(r.sel).some((s) => g.v2match.test(subject(s)))).flatMap(decl);
    const missing = decl(rule).filter((p) => !covers(mine, p) && !(NOT_NEEDED[g.v1sel] ?? []).includes(p));
    assert.deepEqual(missing, [], `v1 ${g.v1sel} sets ${missing.join(', ')} that no v2 rule overrides`);
  });
}

test('the v2 phone .topbar sets display explicitly, and so does the default one (v1 hides .topbar at 720 px; v2 shows it to 767 px)', () => {
  const rules = parseRules(fs.readFileSync(path.join(ROOT, 'public/v2/css/layout.css'), 'utf8'));
  const base = rules.find((r) => r.at === '' && selectors(r.sel).includes('.topbar') );
  const phone = rules.find((r) => r.at === '@media (max-width: 47.99rem)' && r.sel === '.topbar');
  assert.ok(base && declarations(base.body).some((d) => d.prop === 'display' && d.value === 'none'));
  assert.ok(phone && declarations(phone.body).some((d) => d.prop === 'display' && d.value === 'flex'));
  for (const p of ['position', 'top', 'border', 'border-bottom']) assert.ok(declarations(phone.body).some((d) => d.prop === p), `phone .topbar sets ${p}`);
});

test('only one top bar and one Main nav are displayed at any width: display:none, never visibility or opacity', () => {
  const rules = parseRules(fs.readFileSync(path.join(ROOT, 'public/v2/css/layout.css'), 'utf8'));
  const tabHidden = rules.find((r) => r.at === '@media (max-width: 47.99rem)' && r.sel === '.tabbar');
  assert.ok(tabHidden && declarations(tabHidden.body).some((d) => d.prop === 'display' && d.value === 'none !important'), '.tabbar is display:none !important on the phone');
  const bad = v2.filter((r) => selectors(r.sel).some((s) => /\.(?:tabbar|topbar|bottomnav)(?![\w-])/.test(s)))
    .filter((r) => declarations(r.body).some((d) => d.prop === 'visibility' || d.prop === 'opacity'));
  assert.deepEqual(bad.map((r) => `${r.file}: ${r.sel}`), []);
  const routeHide = rules.find((r) => /data-route="edit"/.test(r.sel) && /\.tabbar/.test(r.sel));
  assert.ok(routeHide && declarations(routeHide.body).some((d) => d.prop === 'display' && d.value === 'none !important'), 'the editor and recording routes hide every bar');
});

test('[hidden] hides with !important in the lowest layer, above every component display rule', () => {
  const reset = parseRules(fs.readFileSync(path.join(ROOT, 'public/v2/css/reset.css'), 'utf8'));
  const r = reset.find((x) => x.sel === '[hidden]');
  assert.ok(r && declarations(r.body).some((d) => d.prop === 'display' && d.value === 'none !important'));
  const entry = fs.readFileSync(path.join(ROOT, 'public/v2/css/v2.css'), 'utf8');
  assert.match(entry, /@import url\('\.\/reset\.css'\) layer\(reset\)/);
});

test('#view and the page heading take focus from script without a ring (X8); other tabindex="-1" items keep theirs', () => {
  const base = parseRules(fs.readFileSync(path.join(ROOT, 'public/v2/css/base.css'), 'utf8'));
  const r = base.find((x) => selectors(x.sel).includes('#view:focus-visible'));
  assert.ok(r && declarations(r.body).some((d) => d.prop === 'outline' && d.value === 'none'));
  assert.ok(selectors(r.sel).includes('h1[tabindex="-1"]:focus-visible'));
  assert.ok(!selectors(r.sel).some((s) => s === '[tabindex="-1"]:focus-visible'), 'a bare [tabindex="-1"] rule would hide the ring of roving-tabindex items');
});

test('print: the shot sheet prints without the v2 chrome', () => {
  const layout = parseRules(fs.readFileSync(path.join(ROOT, 'public/v2/css/layout.css'), 'utf8'));
  const r = layout.find((x) => x.at === '@media print');
  assert.ok(r, 'a print rule exists');
  assert.match(r.sel, /body:has\(\.shotsheet\)/);
  for (const c of ['.app', '.tabbar', '.topbar', '.bottomnav', '.skip']) assert.ok(r.sel.includes(c), `${c} is hidden`);
  assert.ok(declarations(r.body).some((d) => d.prop === 'display' && d.value === 'none !important'));
});
