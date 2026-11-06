// R4-V2 F3 (plan 2.2, v6 gate v2-media-widths): the only width breakpoints in public/v2/css are
// 47.99rem, 63.99rem, 64rem (the start of 64-79.99rem) and 79.99rem, plus two container queries: vwrap below 48rem
// (written 47.99rem) and vd below 40rem (written 39.99rem). Other media features (prefers-*, pointer, forced-colors) are free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules } from './v2-css-util.mjs';

const MEDIA_WIDTHS = new Set(['47.99rem', '63.99rem', '64rem', '79.99rem']);
const CONTAINERS = { vwrap: new Set(['47.99rem']), vd: new Set(['39.99rem']) };
const preludes = cssFiles().flatMap((f) => parseRules(f.text).filter((r) => r.at).flatMap((r) => r.at.split(' | ').map((a) => `${f.file}: ${a}`)));
const unique = [...new Set(preludes)];

test('@media width values are only 47.99rem, 63.99rem, 64rem and 79.99rem', () => {
  const bad = [];
  for (const p of unique.filter((x) => /@media\b/.test(x))) {
    const lengths = [...p.matchAll(/(?:(?:min|max)-width\s*:|\bwidth\s*[<>]=?)\s*([\d.]+[a-z%]*)/gi)].map((m) => m[1]);
    for (const l of lengths) if (!MEDIA_WIDTHS.has(l)) bad.push(`${p} (${l})`);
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
