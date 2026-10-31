// M1 Lane C finish — CSS presence + escaping correctness tests.
// 1. studio.css has the new .hookcheck-card and .shotsheet classes.
// 2. buildShotSheet returns RAW strings (not HTML-escaped) — double-escaping
//    must not happen; the view's html`` tag handles escaping at render time.
// 3. Rendered HTML via the minimal html helper shows &, <, " exactly once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildShotSheet } from '../src/content/shot-sheet.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studioCss = fs.readFileSync(path.join(root, 'public/css/studio.css'), 'utf8');

// ── Minimal html/esc/raw from lib.js (for render-time escaping simulation) ────
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
function renderV(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderV).join('');
  return esc(v);
}
function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < values.length) out += renderV(values[i]); });
  return new Raw(out);
}

// ── CSS presence tests ─────────────────────────────────────────────────────────

test('studio.css: .hookcheck-card selector exists', () => {
  assert.ok(studioCss.includes('.hookcheck-card'), '.hookcheck-card not found in studio.css');
});

test('studio.css: .hookcheck-warn row uses warn colour variable', () => {
  assert.ok(
    studioCss.includes('--warn') && studioCss.includes('.hookcheck-'),
    '.hookcheck- rows should reference --warn or --good colour tokens',
  );
});

test('studio.css: .shotsheet selector exists', () => {
  assert.ok(studioCss.includes('.shotsheet'), '.shotsheet not found in studio.css');
});

test('studio.css: .shotsheet-hook is large/bold (font-weight or font-size set)', () => {
  // The hook line must be visually prominent
  const idx = studioCss.indexOf('.shotsheet-hook');
  assert.ok(idx !== -1, '.shotsheet-hook not found in studio.css');
  const block = studioCss.slice(idx, studioCss.indexOf('}', idx) + 1);
  assert.ok(
    block.includes('font-weight') || block.includes('font-size'),
    '.shotsheet-hook should set font-weight or font-size',
  );
});

test('studio.css: @media print block exists and hides app chrome', () => {
  assert.ok(studioCss.includes('@media print'), '@media print not found in studio.css');
  // The print block should hide the topbar or sidebar
  const printIdx = studioCss.lastIndexOf('@media print');
  const printBlock = studioCss.slice(printIdx);
  assert.ok(
    printBlock.includes('display: none') || printBlock.includes('display:none'),
    '@media print block should hide elements (display: none)',
  );
  // Only while the shot sheet is open: printing any other page or modal stays as the browser does it.
  assert.ok(printBlock.includes('body:has(.shotsheet)') && printBlock.includes('.modal-backdrop:has(.shotsheet)'), 'print rules must be scoped to the shot sheet');
  assert.ok(!/^\s*\.modal-backdrop\s*\{/m.test(printBlock) && !/^\s*body\s*\{/m.test(printBlock), 'no unscoped .modal-backdrop or body rule in the print block');
});

test('studio.css: .shotsheet-scene list is readable at 390 px (no fixed width wider than 390px)', () => {
  // Check no hard-coded width wider than 390px on shotsheet elements
  const matches = studioCss.matchAll(/\.shotsheet[^{]*\{([^}]+)\}/g);
  for (const m of matches) {
    const decls = m[1];
    const widthMatch = decls.match(/(?:^|\s)width:\s*(\d+)px/);
    if (widthMatch) {
      const w = Number(widthMatch[1]);
      assert.ok(w <= 390, `shotsheet element has fixed width ${w}px > 390px (breaks phone layout)`);
    }
  }
});

// ── Escaping tests ─────────────────────────────────────────────────────────────

// buildShotSheet must return RAW (unescaped) strings so the view's html tag
// escapes once at render time.  If it HTML-escaped AND the html tag escaped
// again, "&" → "&amp;" → "&amp;amp;" in the output.

test('buildShotSheet returns raw (unescaped) strings — no pre-escaped entities', () => {
  const pkg = {
    recommendedHook: 0,
    hooks: [{ text: 'Aapka data khatam?', angle: 'question', rationale: 't' }],
    scenes: [{
      id: 's1', role: 'hook',
      narration: 'Use & to join, <em> is HTML, say "hello".',
      visual: { type: 'title', headline: 'A & B' },
      broll: null, claimIds: [],
    }],
    cover: { text: 'A & B' },
    cta: { text: 'Comment "tips" likho', action: 'comment' },
    platforms: { youtube: { title: 'Test', tags: [] } },
  };
  const sheet = buildShotSheet(pkg);

  // Raw strings: no HTML entities in the returned data
  assert.ok(
    !sheet.hookLine.includes('&amp;'),
    `hookLine must be raw — found pre-escaped entity: "${sheet.hookLine}"`,
  );
  assert.ok(
    !sheet.items[0].narration.includes('&amp;'),
    `narration must be raw — found pre-escaped entity: "${sheet.items[0].narration}"`,
  );
  assert.ok(
    !sheet.cta.includes('&amp;'),
    `cta must be raw — found pre-escaped entity: "${sheet.cta}"`,
  );
  // The raw string should contain the literal characters
  assert.ok(sheet.hookLine.includes('&'),  'hookLine should contain raw &');
  assert.ok(sheet.items[0].narration.includes('<'), 'narration should contain raw <');
  assert.ok(sheet.cta.includes('"'),       'cta should contain raw "');
});

test('html tag escapes once: &, <, " in a narration line appear correctly in rendered HTML', () => {
  const pkg = {
    recommendedHook: 0,
    hooks: [{ text: 'Hook', angle: 'question', rationale: 't' }],
    scenes: [{
      id: 's1', role: 'hook',
      narration: 'A & B < C "quoted"',
      visual: { type: 'title', headline: 'A & B' },
      broll: null, claimIds: [],
    }],
    cover: { text: 'Hook' },
    cta: { text: 'Comment karo', action: 'comment' },
    platforms: { youtube: { title: 'Test', tags: [] } },
  };
  const sheet = buildShotSheet(pkg);

  // Simulate the view rendering via the html tag (raw() wraps the narration):
  // studio-shotsheet.js does: html`...<p>${raw(item.narration)}</p>...`
  // raw() inserts as-is, so the view must escape before passing to raw(), OR
  // pass the already-raw value and let the html tag handle literal text.
  // The correct pattern: pass item.narration WITHOUT raw() so html tag escapes it.
  const rendered = html`<p>${sheet.items[0].narration}</p>`.toString();

  // Should appear as HTML entities — once, not double-encoded
  assert.ok(rendered.includes('&amp;'),  'rendered HTML: & → &amp;');
  assert.ok(rendered.includes('&lt;'),   'rendered HTML: < → &lt;');
  assert.ok(rendered.includes('&quot;'), 'rendered HTML: " → &quot;');
  assert.ok(!rendered.includes('&amp;amp;'),  'no double-encoding of &');
  assert.ok(!rendered.includes('&amp;lt;'),   'no double-encoding of <');
  assert.ok(!rendered.includes('&amp;quot;'), 'no double-encoding of "');
});

test('no silent failure: studio-hookcheck.js shows English error text in the catch block', () => {
  // The exact English fallback message must appear in the source — it only
  // belongs in the catch/error branch, not the success path.
  const src = fs.readFileSync(
    path.join(root, 'public/js/views/studio-hookcheck.js'), 'utf8',
  );
  assert.ok(
    src.includes('Hook check could not run'),
    'studio-hookcheck.js must contain "Hook check could not run" error text (shown when the fetch fails)',
  );
});
