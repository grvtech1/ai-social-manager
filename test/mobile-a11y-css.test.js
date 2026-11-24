/**
 * R4-W1 (Q8) phone accessibility, read from the CSS and HTML source (no browser, no packages).
 *  - bottom bar text is at least 12 px and sentence case
 *  - .btn.sm is at least 44 px high on phone / touch
 *  - no `outline: none` without a visible focus replacement
 *  - <main> is not a live region; the two small live regions (polite status, assertive alert) exist
 * Run: node --test test/mobile-a11y-css.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const read = (rel) => fs.readFileSync(path.join(PUBLIC, rel), 'utf8');

/** Flat list of {at, selector, body} (no CSS nesting in these files; @media / @supports / @keyframes are containers). */
function parseCss(src) {
  const css = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const at = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      const prelude = css.slice(start, i).split(';').pop().trim();
      if (prelude.startsWith('@') && !/^@(font-face|page)/.test(prelude)) { at.push(prelude); start = i + 1; continue; }
      const end = css.indexOf('}', i);
      rules.push({ at: at.join(' and '), selector: prelude, body: css.slice(i + 1, end) });
      i = end; start = end + 1;
    } else if (css[i] === '}') { at.pop(); start = i + 1; }
  }
  return rules;
}
const decl = (body, prop) => body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, 'i'))?.[1].trim() ?? null;
const px = (v) => (v && /^(\d+(?:\.\d+)?)px$/.test(v) ? Number(RegExp.$1) : null);

const CSS_FILES = ['css/app.css', 'css/ideas.css', 'css/posts.css'];
const rulesOf = (file) => parseCss(read(file));

test('bottom bar text is at least 12 px and not forced to uppercase', () => {
  const bar = rulesOf('css/app.css').filter((r) => r.selector.split(',').some((s) => s.trim().startsWith('.bottombar')));
  const sized = bar.filter((r) => decl(r.body, 'font-size') !== null);
  assert.ok(sized.length >= 2, 'expected the .bottombar nav a and .bottombar-more-btn rules to set a font-size');
  for (const r of sized) {
    const size = px(decl(r.body, 'font-size'));
    assert.ok(size !== null && size >= 12, `${r.selector}: font-size is ${decl(r.body, 'font-size')}, needs at least 12px`);
  }
  for (const r of bar) {
    assert.notEqual(decl(r.body, 'text-transform'), 'uppercase', `${r.selector}: bottom bar labels are sentence case, not uppercase`);
  }
});

test('.btn.sm is at least 44 px high on phone / touch, and that rule comes after the base .btn.sm', () => {
  const rules = rulesOf('css/app.css');
  const baseIdx = rules.findIndex((r) => r.selector === '.btn.sm' && r.at === '');
  assert.ok(baseIdx >= 0, 'base .btn.sm rule not found');
  const touch = rules.findIndex((r, i) => i > baseIdx && r.selector.split(',').some((s) => s.trim() === '.btn.sm')
    && /max-width:\s*720px|pointer:\s*coarse/.test(r.at));
  assert.ok(touch > baseIdx, 'no .btn.sm rule under a phone (max-width: 720px) or touch (pointer: coarse) query after the base rule');
  const h = px(decl(rules[touch].body, 'min-height'));
  assert.ok(h !== null && h >= 44, `.btn.sm min-height on phone/touch is ${h}px, needs at least 44px`);
});

// Programmatic-focus targets that are not in the tab order (tabindex="-1"): the ring would frame the whole page.
// '.prompter:focus-visible' is the full-screen teleprompter dialog: it takes focus when it opens (its buttons keep their own visible rings).
const OUTLINE_NONE_OK = new Set(['.view', '.prompter:focus-visible']);

test('no `outline: none` without a visible focus replacement', () => {
  const all = CSS_FILES.flatMap((f) => rulesOf(f).map((r) => ({ ...r, file: f })));
  const ring = (body) => {
    const o = decl(body, 'outline');
    return (o !== null && !/^(none|0)\b/.test(o)) || /box-shadow\s*:/i.test(body);
  };
  const bad = [];
  let seen = 0;
  for (const r of all.filter((x) => /outline\s*:\s*(none|0)\b/i.test(x.body))) {
    seen += 1;
    const parts = r.selector.split(',').map((s) => s.trim());
    const ok = parts.every((sel) => {
      if (OUTLINE_NONE_OK.has(sel) || sel.includes(':not(:focus-visible)')) return true;
      if (ring(r.body)) return true; // same rule swaps the outline for a ring (e.g. input:focus glow)
      const base = sel.replace(/:focus(?!-)/g, '');
      return all.some((o) => o.selector.split(',').some((s) => s.trim() === `${base}:focus-visible`) && ring(o.body));
    });
    if (!ok) bad.push(`${r.file}: ${r.selector}`);
  }
  assert.ok(seen >= 1, 'parser found no outline:none rule at all; the check is vacuous');
  assert.deepEqual(bad, [], `outline: none without a :focus-visible replacement:\n  ${bad.join('\n  ')}`);
});

test('<main> is not a live region; a polite status and an assertive alert region exist', () => {
  const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
  const main = html.match(/<main\b[^>]*>/i)?.[0] ?? '';
  assert.ok(main, '<main> not found in index.html');
  assert.ok(!/aria-live|role="(status|alert|log)"/i.test(main), `<main> must not be a live region: ${main}`);
  const polite = /<div[^>]*(aria-live="polite"|role="status")[^>]*>/i.test(html.replace(main, ''));
  const assertive = /<div[^>]*(aria-live="assertive"|role="alert")[^>]*>/i.test(html);
  assert.ok(polite, 'no polite status region (toasts) outside <main>');
  assert.ok(assertive, 'no assertive alert region in index.html');
});
