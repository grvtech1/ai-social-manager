// R4-W1 (W1-D item 3): errors are announced once, assertively, in #alert-region. The visible error toast stays but is
// hidden from screen readers (so the polite #toasts region does not read it a second time); success toasts stay polite.
// Dependency-free: lib.js runs against a small stubbed document.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const writes = [];
let region = null;
const toastsBox = { children: [], appendChild(c) { this.children.push(c); } };
const makeRegion = () => ({ _t: '', get textContent() { return this._t; }, set textContent(v) { this._t = v; writes.push(v); } });
const timers = [];
globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
globalThis.document = {
  querySelector: () => null,
  addEventListener() {},
  documentElement: { dataset: {} },
  createElement: () => ({ attrs: {}, className: '', textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }),
  getElementById: (id) => (id === 'toasts' ? toastsBox : id === 'alert-region' ? region : null),
};
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { toast, showError } = await import('../public/js/lib.js');

const reset = () => { region = makeRegion(); writes.length = 0; toastsBox.children.length = 0; timers.length = 0; };

test('an error toast is written into #alert-region, and its visible copy is hidden from screen readers', () => {
  reset();
  toast('Could not save.', 'bad');
  assert.equal(region.textContent, 'Could not save.');
  const [visible] = toastsBox.children;
  assert.equal(visible.textContent, 'Could not save.', 'the visible toast stays');
  assert.equal(visible.attrs['aria-hidden'], 'true', 'not read a second time by the polite #toasts region');
});

test('a success toast stays in the polite region only: the alert region is untouched and the toast is not hidden', () => {
  reset();
  toast('Saved.');
  assert.deepEqual(writes, []);
  assert.equal(region.textContent, '');
  assert.equal(toastsBox.children[0].attrs['aria-hidden'], undefined);
});

test('the same error twice is announced twice: the region is cleared first, then set', () => {
  reset();
  toast('Could not save.', 'bad');
  toast('Could not save.', 'bad');
  assert.deepEqual(writes, ['', 'Could not save.', '', 'Could not save.']);
});

test('showError sends the full message (with its hint) to the alert region once', () => {
  reset();
  showError({ message: 'Instagram refused the post', hint: 'Reconnect it' });
  assert.deepEqual(writes, ['', 'Instagram refused the post — Reconnect it']);
  assert.equal(toastsBox.children.length, 1);
});

test('when the error toast goes away, the alert region is emptied (only if it still holds that message)', () => {
  reset();
  toast('First.', 'bad');
  toast('Second.', 'bad');
  assert.equal(region.textContent, 'Second.');
  timers.forEach((t) => t.fn());
  assert.equal(region.textContent, '', 'the last message is cleared');
  region.textContent = 'Something newer';
  timers[0].fn();
  assert.equal(region.textContent, 'Something newer', 'a newer message is not wiped by an older toast');
});

test('a page without #alert-region still shows the toast, does not throw, and does NOT hide the toast (else the error is announced nowhere)', () => {
  reset();
  region = null;
  assert.doesNotThrow(() => toast('Could not save.', 'bad'));
  assert.equal(toastsBox.children.length, 1);
  assert.equal(toastsBox.children[0].attrs['aria-hidden'], undefined, 'the polite #toasts region announces it instead');
});

test('index.html: one assertive #alert-region (visually hidden) beside the one polite #toasts', () => {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'index.html'), 'utf8');
  const alerts = [...page.matchAll(/<div id="alert-region"([^>]*)>/g)];
  assert.equal(alerts.length, 1);
  assert.match(alerts[0][1], /class="sr-only"/);
  assert.match(alerts[0][1], /role="alert"/);
  assert.match(alerts[0][1], /aria-live="assertive"/);
  assert.match(page, /<div id="toasts"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.equal([...page.matchAll(/aria-live="assertive"/g)].length, 1, 'no second assertive region');
});
