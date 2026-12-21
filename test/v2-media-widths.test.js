// R4-V2 F3 (plan 2.2, v6 gate v2-media-widths): the only width breakpoints in public/v2/css are
// 47.99rem, 63.99rem, 64rem (the start of 64-79.99rem) and 79.99rem, plus two container queries: vwrap below 48rem
// (written 47.99rem) and vd below 40rem (written 39.99rem). Other media features (prefers-*, pointer, forced-colors) are free.
// Wave 4 (real-data preview): TWO more widths, allowed ONLY in the Reel Pop look's top bar (looks/reelpop.css): 83.99rem (1,344 px) and 89.99rem (1,440 px). With the count badges of real
// data, eight tabs + search + New video + three buttons + the status pill need about 1,362 px with the "Ctrl K" hint on the search button and about 1,290 px without it. At 1,280 px
// (the old 79.99rem edge) the eighth tab was drawn on top of the pill. So: below 84 rem the extra tabs go behind More (1,344 px keeps 35 px free), below 90 rem the hint goes. Measured by
// the shell browser test (test/v2-shell-browser.test.js, "top bar: at 390 ... 1600 px"). A page or a feature may not use them.
// A third top bar width, 95.99rem (1,536 px), is the one below which the "New screens" text button is hidden (UI3 Settings A: at 1,440 px that button put the eighth tab on the status pill).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules } from './v2-css-util.mjs';

const MEDIA_WIDTHS = new Set(['47.99rem', '63.99rem', '64rem', '79.99rem']);
const TOP_BAR_WIDTHS = new Set(['83.99rem', '89.99rem', '95.99rem']); // only in looks/reelpop.css (the top bar)
const CONTAINERS = { vwrap: new Set(['47.99rem']), vd: new Set(['39.99rem']) };
const preludes = cssFiles().flatMap((f) => parseRules(f.text).filter((r) => r.at).flatMap((r) => r.at.split(' | ').map((a) => `${f.file}: ${a}`)));
const unique = [...new Set(preludes)];

const TOP_BAR_FILE = 'looks/reelpop.css';

test('@media width values are only 47.99rem, 63.99rem, 64rem and 79.99rem (plus 83.99rem, 89.99rem and 95.99rem in the top bar file)', () => {
  const bad = [];
  for (const p of unique.filter((x) => /@media\b/.test(x))) {
    const lengths = [...p.matchAll(/(?:(?:min|max)-width\s*:|\bwidth\s*[<>]=?)\s*([\d.]+[a-z%]*)/gi)].map((m) => m[1]);
    const inTopBarFile = p.startsWith(`${TOP_BAR_FILE}: `);
    for (const l of lengths) if (!MEDIA_WIDTHS.has(l) && !(inTopBarFile && TOP_BAR_WIDTHS.has(l))) bad.push(`${p} (${l})`);
    if (/(?:min|max)-(?:inline-size|height)|\bheight\b|\binline-size\b/i.test(p)) bad.push(`${p} (size feature other than width)`);
  }
  assert.deepEqual(bad, []);
});

test('@container queries are only vwrap (47.99rem) and vd (39.99rem)', () => {
  const bad = [];
  for (const p of unique.filter((x) => /@container\b/.test(x))) {
    const m = p.match(/@container\s+([\w-]+)\s*\(([^)]*)\)/);
    if (!m || !CONTAINERS[m[1]]) { bad.push(p); continue; }
    const lengths = [...m[2].matchAll(/([\d.]+[a-z%]*)/g)].map((x) => x[1]);
    for (const l of lengths) if (!CONTAINERS[m[1]].has(l)) bad.push(`${p} (${l})`);
  }
  assert.deepEqual(bad, []);
});

test('the gate sees the breakpoints layout.css uses', (t) => {
  const used = new Set(unique.flatMap((p) => [...p.matchAll(/([\d.]+)rem/g)].map((m) => `${m[1]}rem`)));
  t.diagnostic(`breakpoints in use: ${[...used].sort().join(', ')}`);
  assert.ok(used.has('47.99rem') && used.has('63.99rem') && used.has('79.99rem'));
});

test('the three top bar widths (83.99rem, 89.99rem, 95.99rem) are used by the top bar file and by no other file', () => {
  const users = unique.filter((p) => /@media\b/.test(p) && [...TOP_BAR_WIDTHS].some((w) => p.includes(w)));
  assert.ok(users.some((p) => p.includes('83.99rem')) && users.some((p) => p.includes('89.99rem')) && users.some((p) => p.includes('95.99rem')), 'the top bar uses all three widths');
  assert.deepEqual(users.filter((p) => !p.startsWith(`${TOP_BAR_FILE}: `)), []);
});
