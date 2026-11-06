// R4-V2 F3 (fix round): v1 sheets stay loaded in a lower layer until P10, so a class name that v1 also defines (.card, .btn, .app ...)
// is a collision. Every class name shared between v2 CSS and any v1 sheet must be listed below with a reason, and every v2 rule that
// mentions a shared name must be scoped (a v2-only ancestor or [data-kind="v2"]) unless the list says the bare rule is intended.
// Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cssFiles, parseRules, selectors } from './v2-css-util.mjs';

// name -> { bare: true when an unscoped v2 rule is intended, why }
const SHARED = {
  app: { why: 'v1 draws <div class="next-step app"> (App is working banner): only `body > .app`, the v2 wrapper, may be styled' },
  bad: { why: 'v1 .bad is a status colour; v2 styles it only under .band' },
  brand: { bare: true, why: 'v1 uses .brand only as `.topbar .brand` inside its own shell, which does not exist in the v2 frame' },
  btn: { why: 'v1 buttons: v2 restyles .btn only in the shell, dialogs, sheets and [data-kind="v2"]' },
  'btn-icon': { why: 'same as .btn' },
  card: { why: 'v1 .card is in 12 rules; v2 styles it only inside [data-kind="v2"]' },
  dot: { why: 'v1 .dot.pass/.warn/.fail are status dots; v2 styles .dot only under .sys' },
  help: { why: 'v1 .help is small helper text; the bridge styles it only as `[data-kind="v2"] .pp-bridge--connections p.small > .help` (the "Not exported" line of the weekly bundle)' },
  'table-wrap': { why: 'v1 .table-wrap { overflow-x: auto } wraps every older table; the bridge styles it only under `[data-kind="v2"] .pp-bridge` (a table scrolls inside its own box)' },
  tabs: { why: 'v1 .tabs is the row of tabs of an older page (scrolls sideways, fades at its right end); the bridge only switches off studio.css\'s second fade, as `[data-kind="v2"] .pp-bridge .tabs.has-more::after`' },
  'has-more': { why: 'v1 lib.js edgeFade() sets .has-more on a row that scrolls sideways; v2 only reads it in the bridge rule above' },
  lbl: { why: 'v1 .sb-controls .lbl; v2 styles .lbl only under .tabbar' },
  modal: { bare: true, why: 'the v2 rule only re-points three custom properties (quiet scope) on v1 modals' },
  num: { why: 'v1 `td.num` right-aligned numbers; v2 styles .num only inside [data-kind="v2"]' },
  shotsheet: { bare: true, why: 'the print rule keys off v1\'s shot sheet on purpose: it hides the v2 chrome when that sheet is open' },
  next: { why: 'v1 .ig-nav.next and .next-step; v2 styles the lead card only inside [data-kind="v2"]' },
  pill: { why: 'v1 .pill is a count bubble; v2 styles the icon bubble only under .bottomnav' },
  seg: { why: 'v1 .seg is the studio segmented control; v2 styles it only inside [data-kind="v2"]' },
  small: { why: 'v1 .small; v2 styles it only inside [data-kind="v2"]' },
  toasts: { bare: true, why: '#toasts is the v2 shell container and `toasts` is the v1 helper hook; leaks are guarded by v2-shell-hazards' },
  topbar: { bare: true, why: 'the v2 phone bar; the v1 shell (and its .topbar) is not in the v2 frame; leaks are guarded by v2-shell-hazards' },
};
// ancestors that exist only in the v2 frame (or only inside v2 views). `body > .app` is NOT one: old pages live inside that wrapper,
// so `body > .app .card {}` would restyle them; only the wrapper rule itself (WRAPPER) is exempt.
const WRAPPER = /^body(?::has\([^)]*\))?\s*>\s*\.app$/;
const V2_ONLY = ['[data-kind="v2"]', '.tabbar', '.bottomnav', '.pagebar', '.sheet-body', '.band', '.sys', '.searchbtn'];

const classesOf = (sel) => [...sel.replace(/\[[^\]]*\]/g, '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
const v1Classes = new Set(
  fs.readdirSync(path.join(ROOT, 'public', 'css')).filter((f) => f.endsWith('.css'))
    .flatMap((f) => parseRules(fs.readFileSync(path.join(ROOT, 'public', 'css', f), 'utf8')).filter((r) => !r.sel.startsWith('@')).flatMap((r) => selectors(r.sel).flatMap(classesOf))),
);
const v2Rules = cssFiles().filter((f) => f.file !== 'tokens.css').flatMap((f) => parseRules(f.text).filter((r) => !r.sel.startsWith('@')).map((r) => ({ ...r, file: f.file })));
const v2Parts = v2Rules.flatMap((r) => selectors(r.sel).map((s) => ({ file: r.file, sel: s, classes: classesOf(s) })));
const sharedNow = [...new Set(v2Parts.flatMap((p) => p.classes).filter((c) => v1Classes.has(c)))].sort();

test('every class name shared by v2 CSS and a v1 sheet is on the allowlist with a reason (and the list has no stale entry)', () => {
  assert.ok(v1Classes.size > 100, 'v1 sheets were read');
  assert.deepEqual(sharedNow.filter((c) => !(c in SHARED)), [], 'new shared name: add it with a reason, or rename the v2 class');
  assert.deepEqual(Object.keys(SHARED).filter((c) => !sharedNow.includes(c)), [], 'stale allowlist entry: remove it');
});

test('every v2 selector that names a shared class is scoped to the v2 frame, unless the allowlist says a bare rule is intended', () => {
  const loose = [];
  for (const p of v2Parts) {
    if (WRAPPER.test(p.sel.replace(/\s*>\s*/g, ' > '))) continue;
    for (const c of p.classes.filter((x) => x in SHARED && !SHARED[x].bare)) {
      if (!V2_ONLY.some((a) => p.sel.replace(/\s*>\s*/g, ' > ').replace(/^body:has\([^)]*\) > /, 'body > ').includes(a))) loose.push(`${p.file}: ${p.sel}  (.${c}: ${SHARED[c].why})`);
    }
  }
  assert.deepEqual(loose, []);
});

test('the shell wrapper rule is `body > .app`, never a bare .app', () => {
  const wrapper = WRAPPER;
  const bare = v2Parts.filter((p) => p.classes.includes('app') && !wrapper.test(p.sel));
  assert.deepEqual(bare.map((p) => `${p.file}: ${p.sel}`), []);
  assert.ok(v2Parts.some((p) => p.sel === 'body > .app'), 'the wrapper rule exists');
});
