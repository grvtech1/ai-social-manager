// UI3 step 5a (review F19/D12): the browser tab says which screen is open, and only after that screen is really on the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageTitle } from '../public/v5/core/page-title.js';
import { createRouter } from '../public/v5/core/router.js';
import { ROUTES } from '../public/v5/core/routes.js';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('every screen has its own title; an unknown name gets the app name alone', () => {
  const titles = Object.keys(ROUTES).map(pageTitle);
  assert.equal(new Set(titles).size, titles.length, titles.join(' | '));
  for (const title of titles) assert.match(title, /^[\w ]+ · AI PopUp$/); // one or two plain words (Picture posts)
  assert.equal(pageTitle('results'), 'Results · AI PopUp');
  assert.equal(pageTitle('review'), 'Check · AI PopUp', 'the same word as the step bar');
  for (const odd of [null, undefined, 'nowhere', 'constructor']) assert.equal(pageTitle(odd), 'AI PopUp');
});

/** The router on a fake window; `leave` lets a page refuse to be left. */
function rig(routes, ask = null) {
  const names = [];
  const win = { location: { hash: '#/home' }, listeners: [], addEventListener(_, fn) { this.listeners.push(fn); }, removeEventListener() {} };
  const view = { innerHTML: '', setAttribute() {}, removeAttribute() {}, querySelector: () => null };
  createRouter({ routes, view, win, leave: { get: () => ask, clear() {} }, index: () => null, restore: (h) => { win.location.hash = h; }, onError() {}, onShown: (name) => names.push(name) });
  const go = async (hash) => { win.location.hash = hash; win.listeners.forEach((fn) => fn()); await tick(); };
  return { names, go };
}
const page = async () => ({ mount: () => () => {} });

test('the router tells which screen is shown once it is mounted, and null when it could not open', async () => {
  const { names, go } = rig({ home: page, videos: page, results: async () => { throw new Error('no file'); } });
  await tick();
  await go('#/videos');
  await go('#/results');
  assert.deepEqual(names, ['home', 'videos', null]);
});

test('a move the page refused does not change the title', async () => {
  const { names, go } = rig({ home: page, videos: page }, () => false);
  await tick();
  await go('#/videos');
  assert.deepEqual(names, ['home']);
});
