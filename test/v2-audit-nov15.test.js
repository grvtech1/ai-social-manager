// 15 Nov 2026 Hallmark audit of the v2 UI (his "yes agree"): the small, safe Floor/Reflex fixes, read straight from the CSS.
// The bigger look choices (italic word in headings, tracked capital labels, dot-joined meta lines) are his call and not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const css = (rel) => fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'v2', 'css', rel), 'utf8');
const rule = (text, selector) => {
  const at = text.indexOf(`${selector} {`);
  return at < 0 ? null : text.slice(at, text.indexOf('}', at));
};

test('the bottom sheet and the toasts size against the visible width (100%), never 100vw (Windows scrollbars)', () => {
  assert.doesNotMatch(rule(css('components/shell.css'), '.pp-sheet') ?? '', /100vw/);
  assert.doesNotMatch(rule(css('layout.css'), '.toasts') ?? '', /100vw/);
});

test('an open dialog locks the page with overflow: clip (sticky bars keep working), never hidden', () => {
  const lock = rule(css('components/widgets.css'), 'html:has(dialog.pp-dialog[open])');
  assert.ok(lock, 'the lock rule exists');
  assert.match(lock, /overflow:\s*clip/);
  assert.doesNotMatch(lock, /overflow:\s*hidden/);
});

test('a button shows it is pressed (:active), and not when it is disabled', () => {
  const look = css('looks/reelpop.css');
  assert.match(look, /\.btn:active:not\(\[aria-disabled="true"\]\):not\(:disabled\)\s*\{[^}]*transform:\s*translateY\(1px\)/);
});
