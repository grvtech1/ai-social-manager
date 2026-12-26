// The router option a screen sets when all its addresses are one page (Ideas: its views and open story): no second mount. Screens that do not
// set it behave as before: every new address mounts them again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../public/v5/core/router.js';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { ROUTES } from '../public/v5/core/routes.js';

const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0)); };

async function rig(start) {
  const listeners = {};
  const win = {
    location: { hash: start },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: () => {},
    async go(next) { win.location.hash = next; listeners.hashchange?.(); await flush(); },
  };
  const view = { innerHTML: '', setAttribute() {}, removeAttribute() {}, querySelector: () => null };
  const log = [];
  const restored = [];
  const page = (name) => async () => ({ mount: () => { log.push(`+${name}`); return () => log.push(`-${name}`); } });
  const leave = createLeaveRegistry();
  createRouter({
    routes: { home: page('home'), ideas: Object.assign(page('ideas'), { onePage: true }), videos: page('videos') },
    view, win, leave, onError: () => {}, restore: (hash) => { restored.push(hash); win.location.hash = hash; },
  });
  await flush();
  return { win, log, leave, restored };
}

test('a one-page screen is mounted once, whatever its address says after the name', async () => {
  const { win, log } = await rig('#/ideas');
  for (const hash of ['#/ideas?view=topics', '#/ideas?id=t1&view=topics', '#/ideas?view=topics', '#/ideas']) await win.go(hash);
  assert.deepEqual(log, ['+ideas']);
  await win.go('#/videos');
  await win.go('#/ideas?view=later');
  assert.deepEqual(log, ['+ideas', '-ideas', '+videos', '-videos', '+ideas'], 'leaving it and coming back is as before');
});

test('the other screens still mount again for every new address', async () => {
  const { win, log } = await rig('#/videos');
  await win.go('#/videos?filter=waiting');
  await win.go('#/videos?filter=waiting');
  assert.deepEqual(log, ['+videos', '-videos', '+videos']);
});

test('a refused move goes back to the address the one-page screen was on last, not the first one', async () => {
  const { win, leave, restored } = await rig('#/ideas');
  await win.go('#/ideas?view=drafts');
  leave.set(() => false);
  await win.go('#/videos');
  assert.deepEqual(restored, ['#/ideas?view=drafts']);
});

test('only Ideas and Your files ask for it', () => {
  assert.deepEqual(Object.keys(ROUTES).filter((name) => ROUTES[name].onePage), ['ideas', 'files']);
});
