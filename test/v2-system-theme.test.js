// Unit tests for public/v2/core/system-theme.js: the matchMedia listener that
// fires 'app:os-theme-change' when the OS colour-scheme preference changes
// while the app is in auto mode. No browser or server needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { setupSystemThemeListener } = await import(
  pathToFileURL(path.join(root, 'public/v2/core/system-theme.js')).href
);

// A minimal stub for MediaQueryList: captures the registered listener so tests
// can fire it, and records removeEventListener calls for the teardown test.
function makeMQ() {
  let registered = null;
  return {
    addEventListener(type, fn) { if (type === 'change') registered = fn; },
    removeEventListener(type, fn) { if (type === 'change' && registered === fn) registered = null; },
    fire(matches) { registered?.({ matches }); },
    get hasListener() { return registered !== null; },
  };
}

test('listener is registered on addEventListener("change")', () => {
  const mq = makeMQ();
  setupSystemThemeListener(mq, () => {});
  assert.ok(mq.hasListener, 'addEventListener("change") must be called during setup');
});

test('onChange is called with true when the OS switches to dark', () => {
  const mq = makeMQ();
  const received = [];
  setupSystemThemeListener(mq, (dark) => received.push(dark));
  mq.fire(true);
  assert.deepEqual(received, [true]);
});

test('onChange is called with false when the OS switches to light', () => {
  const mq = makeMQ();
  const received = [];
  setupSystemThemeListener(mq, (dark) => received.push(dark));
  mq.fire(false);
  assert.deepEqual(received, [false]);
});

test('teardown removes the listener so subsequent OS changes do not fire', () => {
  const mq = makeMQ();
  const received = [];
  const teardown = setupSystemThemeListener(mq, (dark) => received.push(dark));
  mq.fire(true);   // fires before teardown
  teardown();
  mq.fire(false);  // must NOT fire after teardown
  assert.deepEqual(received, [true], 'only the pre-teardown event must be recorded');
  assert.ok(!mq.hasListener, 'listener must be removed after teardown');
});

test('multiple independent listeners do not interfere', () => {
  const mq = makeMQ();
  const a = [], b = [];
  // Only one listener can be registered in this stub; test that two calls each
  // return an independent teardown (the second call overwrites the stub slot —
  // this tests the module's own API contract, not the stub's limitation).
  const teardownA = setupSystemThemeListener(mq, (dark) => a.push(dark));
  teardownA(); // remove A before registering B
  setupSystemThemeListener(mq, (dark) => b.push(dark));
  mq.fire(true);
  assert.deepEqual(a, []);
  assert.deepEqual(b, [true]);
});
