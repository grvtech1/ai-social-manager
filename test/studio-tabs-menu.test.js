// The video's "More" tab menu (Sources, History, ...) opens BELOW the tab row. The row (.tabs) scrolls sideways (overflow-x: auto), which
// also clips anything below it, so the menu was invisible and he could not reach Sources (13 Nov 2026). The video's tabs must not clip.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../public/css/studio.css', import.meta.url), 'utf8');
const appCss = fs.readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');

test('the base .tabs row clips (that is why the video tabs need their own rule)', () => {
  assert.match(appCss, /\.tabs\s*\{[^}]*overflow-x:\s*auto/);
});

test('#detail-tabs lets its More menu show: overflow visible, wrapping instead of scrolling', () => {
  const rule = /#detail-tabs\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /overflow:\s*visible/);
  assert.match(rule, /flex-wrap:\s*wrap/);
});

test('the menu panel is positioned under the row and above the content', () => {
  const rule = /\.aur-dropdown\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /top:\s*100%/);
  assert.match(rule, /z-index:\s*\d+/);
});
