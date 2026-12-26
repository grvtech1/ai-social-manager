// UI3 row 15.8: the check list of the 3D engine in Settings, under the Reel engine switch: what is missing and how to put it right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_IDS, readReel, REEL_STATUS_PATH } from '../public/v5/features/settings/reel-check.model.js';
import { reelCheckView } from '../public/v5/features/settings/reel-check.view.js';
import { mountReelCheck } from '../public/v5/features/settings/reel-check.page.js';
import { ENGINE_NEEDS } from '../src/reels/engine-setup.js';

const status = (over = {}) => ({ enabled: true, rootReady: true, missingTools: [], ...over });
const okOf = (data) => Object.fromEntries(data.rows.map((r) => [r.id, r.ok]));

test('the card lists the reels folder and every program the server checks', () => {
  assert.deepEqual([...CHECK_IDS], ['reels', ...ENGINE_NEEDS.map((n) => n.id)]);
});

test('all there: ready, every line found', () => {
  const data = readReel(status());
  assert.equal(data.state, 'ready');
  assert.deepEqual(data.rows.map((r) => r.ok), [true, true, true, true, true, true]);
});

test('what is missing is marked line by line, also while the switch is off', () => {
  const data = readReel(status({ enabled: false, rootReady: false, missingTools: ['python', 'rig', 'made-up'] }));
  assert.equal(data.state, 'off');
  assert.deepEqual(okOf(data), { reels: false, chrome: true, puppeteer: true, python: false, rhubarb: true, rig: false });
});

test('a tools file the app cannot read: the programs are not known, never "found"', () => {
  const data = readReel(status({ missingTools: null }));
  assert.equal(data.state, 'notSetUp');
  assert.deepEqual(okOf(data), { reels: true, chrome: null, puppeteer: null, python: null, rhubarb: null, rig: null });
});

test('an answer that is not the status is "could not check" with no list', () => {
  for (const odd of [null, undefined, [], 'ready', {}, { enabled: 'yes' }]) {
    const data = readReel(odd);
    assert.equal(data.state, 'unchecked', JSON.stringify(odd));
    assert.deepEqual([...data.rows], []);
  }
});

const view = (s) => String(reelCheckView(s));
test('the view says the state, each line, and how to put a missing one right', () => {
  const out = view({ status: 'ready', data: readReel(status({ missingTools: ['rhubarb'] })) });
  assert.match(out, /Is the 3D engine ready\?/);
  assert.match(out, /Not set up yet: 1 thing is missing\./);
  assert.match(out, /data-check="rhubarb" data-ok="no"[\s\S]*Lip-sync tool[\s\S]*Not found/);
  assert.match(out, /data-check="python" data-ok="yes"[\s\S]*Python[\s\S]*Found/);
  assert.match(out, /Ask Claude to set up the missing ones/);
  assert.match(out, /<button type="button" class="btn sm" data-reel="check">Check again<\/button>/);
  assert.doesNotMatch(out, /ui=2|ui=1/);
});

test('ready says so and gives no repair words; the switch being off is said with the list', () => {
  const ready = view({ status: 'ready', data: readReel(status()) });
  assert.match(ready, /Ready\. Everything the 3D engine needs was found\./);
  assert.doesNotMatch(ready, /set up the missing|Not found/);
  const off = view({ status: 'ready', data: readReel(status({ enabled: false, missingTools: ['rig', 'python'] })) });
  assert.match(off, /The switch is off\. 2 things are missing\./);
});

test('only the reels folder missing: its own repair words, not the tools file', () => {
  const out = view({ status: 'ready', data: readReel(status({ rootReady: false })) });
  assert.match(out, /reels folder next to the app/);
  assert.doesNotMatch(out, /set up the missing/);
});

test('loading, failed and phone', () => {
  assert.match(view({ status: 'loading', data: null }), /Checking…/);
  const failed = view({ status: 'failed', data: null });
  assert.match(failed, /The check did not answer\. Is the app still running\? Press Check again\./);
  assert.match(failed, /data-reel="check"/);
  const phone = view({ status: 'phone', data: null });
  assert.match(phone, /Only the laptop can check this\./);
  assert.doesNotMatch(phone, /data-reel="check"/);
});

// ---------- the wiring ----------
function rig({ answer = status(), phone = false, fail = false } = {}) {
  const calls = [];
  const slot = { innerHTML: '', contains: () => false, querySelector: () => null };
  const on = {};
  const page = mountReelCheck({
    view: { querySelector: (sel) => (sel === '[data-slot="reel-check"]' ? slot : null) },
    request: async (method, path) => { calls.push(`${method} ${path}`); if (fail) throw Object.assign(new Error('x'), { code: 'offline' }); return answer; },
    listen: (type, fn) => { on[type] = fn; },
    isAlive: () => true,
    phone: () => phone,
  });
  const press = () => on.click({ target: { closest: (sel) => (sel === '[data-reel]' ? { dataset: { reel: 'check' } } : null) } });
  return { calls, slot, page, press };
}
const settle = () => new Promise((r) => setImmediate(r));

test('nothing is asked until the group is opened; then one GET, and one more for Check again', async () => {
  const r = rig();
  assert.deepEqual(r.calls, []);
  r.page.show();
  r.page.show(); // a second call while the first is on its way asks nothing
  await settle();
  assert.deepEqual(r.calls, [`GET ${REEL_STATUS_PATH}`]);
  assert.match(r.slot.innerHTML, /Ready\./);
  r.press();
  await settle();
  assert.equal(r.calls.length, 2);
});

test('a phone asks nothing; a failed read says so', async () => {
  const onPhone = rig({ phone: true });
  onPhone.page.show();
  await settle();
  assert.deepEqual(onPhone.calls, []);
  assert.match(onPhone.slot.innerHTML, /Only the laptop can check this\./);
  const broken = rig({ fail: true });
  broken.page.show();
  await settle();
  assert.match(broken.slot.innerHTML, /did not answer/);
});

test('while it reads again the button stays, marked busy, over the list that was there: focus has a place and the press shows', () => {
  const again = view({ status: 'loading', data: readReel(status()) });
  assert.match(again, /data-reel-said[^>]*>Checking…</);
  assert.match(again, /data-check="python"/);
  assert.match(again, /data-reel="check" aria-disabled="true" aria-busy="true">Check again<\/button>/);
  assert.match(view({ status: 'loading', data: null }), /data-reel="check" aria-disabled="true"/);
});

test('a second reading is painted as checking first', async () => {
  const r = rig();
  r.page.show();
  await settle();
  r.press();
  assert.match(r.slot.innerHTML, /Checking…/);
  await settle();
  assert.match(r.slot.innerHTML, /Ready\./);
});
