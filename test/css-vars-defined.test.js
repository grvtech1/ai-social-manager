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
