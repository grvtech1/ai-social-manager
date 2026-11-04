// A `var(--x)` with no fallback and no definition anywhere is an invalid value: a background becomes
// transparent (the "…" and "Aur" menus drew over the page) and a colour falls back to inherit.
// This guards every stylesheet in public/css against that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CSS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'css');

function readSheets() {
  return fs.readdirSync(CSS_DIR)
    .filter((f) => f.endsWith('.css'))
    .map((f) => ({ file: f, text: fs.readFileSync(path.join(CSS_DIR, f), 'utf8') }));
}

test('every var(--name) without a fallback is defined in some stylesheet', () => {
  const sheets = readSheets();
  const defined = new Set();
  for (const { text } of sheets) for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);

  const missing = [];
  for (const { file, text } of sheets) {
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/var\((--[\w-]+)\s*(,)?/g)) {
        if (!m[2] && !defined.has(m[1])) missing.push(`${file}:${i + 1} ${m[1]}`);
      }
    });
  }
  assert.deepEqual(missing, [], `undefined CSS variables:\n${missing.join('\n')}`);
});

test('the dropdown menus have an opaque background token', () => {
  const studio = fs.readFileSync(path.join(CSS_DIR, 'studio.css'), 'utf8');
  for (const sel of ['.tools-more-dropdown', '.aur-dropdown']) {
    const block = studio.match(new RegExp(`${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`));
    assert.ok(block, `${sel} rule exists`);
    assert.match(block[1], /background:\s*var\(--surface\)/, `${sel} uses --surface`);
  }
});

test('the tab path note is not drawn inline in the tab row', () => {
  const studio = fs.readFileSync(path.join(CSS_DIR, 'studio.css'), 'utf8');
  assert.match(studio, /\.tab-path-desc\s*\{[^}]*position:\s*absolute/);
});

// ---- review fix L11 / L12 (3 Nov 2026) --------------------------------------------------------------------------
// A `var(--x, fallback)` whose --x is defined NOWHERE never uses the theme: it always draws its fallback, so a dark
// or dim theme keeps the light colour (--success / --danger fell back to green and crimson, --line to #ddd).
// The only names allowed to be undefined in the stylesheets are ones that JavaScript sets at run time. Today there are
// none: `grep "setProperty('--" public/js` finds nothing (public/js only READS --text, --accent, --series and --bad
// with getComputedStyle; they are all defined in the stylesheets). Add a name here, with the file that sets it, if a
// script ever starts to set a custom property.
const SET_FROM_JAVASCRIPT = new Set([
  // e.g. '--progress' (set by public/js/views/xyz.js via el.style.setProperty)
]);

test('every var(--name, fallback) uses a variable that is defined somewhere (or is set from JavaScript)', () => {
  const sheets = readSheets();
  const defined = new Set(SET_FROM_JAVASCRIPT);
  for (const { text } of sheets) for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);

  const neverThemed = [];
  for (const { file, text } of sheets) {
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/var\((--[\w-]+)\s*,/g)) {
        if (!defined.has(m[1])) neverThemed.push(`${file}:${i + 1} ${m[1]}`);
      }
    });
  }
  assert.deepEqual(neverThemed, [], `variables with a fallback but no definition (the theme is ignored):\n${neverThemed.join('\n')}`);
});

test('the allow-list of JavaScript-set variables holds only names that no stylesheet defines', () => {
  const defined = new Set();
  for (const { text } of readSheets()) for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
  for (const name of SET_FROM_JAVASCRIPT) assert.ok(!defined.has(name), `${name} is defined in a stylesheet: remove it from the allow-list`);
});

test('the success and danger chips use the theme tokens that exist in every theme', () => {
  const panels = fs.readFileSync(path.join(CSS_DIR, 'home-panels.css'), 'utf8');
  const app = fs.readFileSync(path.join(CSS_DIR, 'app.css'), 'utf8');
  assert.doesNotMatch(panels, /--(success|danger)(-bg)?\b/);
  for (const token of ['--good', '--good-bg', '--bad', '--bad-bg', '--border']) {
    const count = [...app.matchAll(new RegExp(`${token}\\s*:`, 'g'))].length;
    assert.ok(count >= 3, `${token} is defined in the light, system-dark and explicit-dark themes (found ${count})`);
  }
  assert.match(panels, /\.health-chip-ok\s*\{[^}]*var\(--good-bg[^}]*var\(--good\b[^}]*var\(--good\b/);
  assert.match(panels, /\.health-chip-error\s*\{[^}]*var\(--bad-bg[^}]*var\(--bad\b[^}]*var\(--bad\b/);
  assert.match(panels, /\.backup-failed-banner\s*\{[^}]*border-left:\s*4px solid var\(--bad\b[^}]*var\(--bad-bg/);
});

test('the editor borders use --border, not an undefined --line', () => {
  const editor = fs.readFileSync(path.join(CSS_DIR, 'editor.css'), 'utf8');
  assert.doesNotMatch(editor, /var\(--line\b/);
  assert.equal([...editor.matchAll(/var\(--border,/g)].length, 8, 'the eight borders that used --line');
});

test('the tab path note is hidden from assistive technology (the title already carries it as the description)', () => {
  const studioJs = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js', 'views', 'studio.js'), 'utf8');
  assert.match(studioJs, /<small class="tab-path-desc" aria-hidden="true">/);
  assert.match(studioJs, /title="\$\{esc\(PATH_DESCS\[k\]\)\}"/, 'the title stays');
  assert.doesNotMatch(studioJs, /<small class="tab-path-desc">/);
});
