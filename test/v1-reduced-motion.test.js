// Hallmark A1: the old screens (public/js) must honour prefers-reduced-motion in their JS smooth scrolls.
// One helper, scrollBehavior(), answers 'auto' when the person asked for less motion; no view may say 'smooth' itself.
// Dependency-free: lib.js runs against a small stubbed document and a stubbed matchMedia.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = {
  querySelector: () => null,
  addEventListener() {},
  documentElement: { dataset: {} },
  createElement: () => ({ attrs: {}, setAttribute() {} }),
  getElementById: () => null,
};
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { scrollBehavior } = await import('../public/js/lib.js');

const withMedia = (fn, run) => {
  const before = globalThis.matchMedia;
  globalThis.matchMedia = fn;
  try { return run(); } finally { globalThis.matchMedia = before; }
};

test('scrollBehavior is auto when the person asks for reduced motion', () => {
  const seen = [];
  const out = withMedia((q) => { seen.push(q); return { matches: true }; }, scrollBehavior);
  assert.equal(out, 'auto');
  assert.deepEqual(seen, ['(prefers-reduced-motion: reduce)']);
});

test('scrollBehavior is smooth when motion is fine', () => {
  assert.equal(withMedia(() => ({ matches: false }), scrollBehavior), 'smooth');
});

test('scrollBehavior is smooth when matchMedia does not exist', () => {
  assert.equal(withMedia(undefined, scrollBehavior), 'smooth');
});

const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));

test('no view asks for a smooth scroll on its own: every one goes through scrollBehavior()', () => {
  const offenders = [];
  for (const file of walk(JS)) {
    if (file.endsWith(`${path.sep}lib.js`)) continue;
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/behavior\s*:\s*['"]smooth['"]/.test(line)) offenders.push(`${path.relative(JS, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test('the five known smooth-scroll places use the helper', () => {
  const read = (rel) => fs.readFileSync(path.join(JS, rel), 'utf8');
  for (const [rel, n] of [['views/posts.js', 1], ['views/setup.js', 1], ['views/studio-aiedit.js', 2], ['views/studio.js', 2]]) {
    const uses = read(rel).match(/behavior: scrollBehavior\(\)/g) ?? [];
    assert.equal(uses.length, n, `${rel} should use scrollBehavior() ${n} time(s)`);
  }
});
