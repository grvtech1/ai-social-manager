// W0.5 Facebook switch in the publisher: while it is off no slot calls the Facebook adapter (Instagram and YouTube are
// unaffected), and after it is turned back on the slots that passed while it was off are NOT posted late: they read
// "Skipped while Facebook was off". Slots after the flip-back publish as usual. A faked clock and counting adapters
// stand in for time and for the platforms (no network).
import './helpers.js';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { setFacebookSwitch } from '../src/publishing/facebook-switch.js';
import { skippedWhileOff } from '../src/publishing/facebook-switch-report.js';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();

function counting() {
  const calls = { facebook: [], instagram: [] };
  const make = (platform) => async ({ post }) => {
    calls[platform].push(post.id);
    return { remoteId: `${platform}-${calls[platform].length}`, url: `https://example.test/${platform}/${calls[platform].length}`, state: 'published' };
  };
  return { calls, adapters: { facebook: make('facebook'), instagram: make('instagram') } };
}

// One approved video scheduled on Facebook and Instagram at `at` (ms). Returns the two post ids.
async function scheduleBoth(db, settings, at, title) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const ids = schedulePublishing(db, settings, item.id, { platforms: ['facebook', 'instagram'], at: iso(at) });
  const posts = db.all('SELECT id, platform FROM posts WHERE id IN (?, ?)', ...ids);
  return { itemId: item.id, fb: posts.find((p) => p.platform === 'facebook').id, ig: posts.find((p) => p.platform === 'instagram').id };
}

function rig() {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'], missedPolicy: 'publish_if_within_window', missedGraceMinutes: 30, lateWindowHours: 48 } });
  saveAccount(db, 'facebook', { status: 'connected' });
  saveAccount(db, 'instagram', { status: 'connected' });
  return { db, settings };
}

const run = (db, settings, postId, adapters) => publishPost({ db, secrets: null, settings, postId, adapters });
const state = (db, id) => db.get('SELECT state, last_error, remote_id FROM posts WHERE id = ?', id);

test('control: with the switch never touched, Facebook and Instagram both publish at their slots', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const slot = T0 + DAY;
  const { fb, ig } = await scheduleBoth(db, settings, slot, 'Control');
  mock.timers.setTime(slot);
  assert.equal((await run(db, settings, fb, adapters)).state, 'published');
  assert.equal((await run(db, settings, ig, adapters)).state, 'published');
  assert.equal(calls.facebook.length, 1);
  assert.equal(calls.instagram.length, 1);
});

test('off for 3 days, 3 Facebook slots inside, jobs run at each slot: 0 Facebook calls, Instagram still publishes', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const slots = [T0 + 30 * HOUR, T0 + 50 * HOUR, T0 + 70 * HOUR];
  const posts = [];
  for (const [i, at] of slots.entries()) posts.push(await scheduleBoth(db, settings, at, `Off ${i}`));
  const approvalsBefore = db.all('SELECT * FROM approvals ORDER BY id');
  setFacebookSwitch(db, false, { now: Date.now() });
  for (const [i, at] of slots.entries()) {
    mock.timers.setTime(at);
    const fbResult = await run(db, settings, posts[i].fb, adapters);
    assert.equal(fbResult.skipped, 'Skipped while Facebook was off');
    assert.equal((await run(db, settings, posts[i].ig, adapters)).state, 'published');
  }
  assert.equal(calls.facebook.length, 0, 'the Facebook adapter was never called');
  assert.equal(calls.instagram.length, 3);
  for (const p of posts) {
    const row = state(db, p.fb);
    assert.equal(row.state, 'missed');
    assert.match(row.last_error, /Skipped while Facebook was off/);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM publish_attempts WHERE post_id = ?', p.fb).n, 0, 'no attempt: nothing was started');
  }
  assert.deepEqual(db.all('SELECT * FROM approvals ORDER BY id'), approvalsBefore, 'approvals untouched');
});

test('off for 3 days, the computer asleep, jobs first run after the flip-back: stale Facebook slots are NOT posted', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const slots = [T0 + 30 * HOUR, T0 + 50 * HOUR, T0 + 70 * HOUR]; // all still inside the 48 h late window at the flip-back
  const posts = [];
  for (const [i, at] of slots.entries()) posts.push(await scheduleBoth(db, settings, at, `Asleep ${i}`));
  setFacebookSwitch(db, false, { now: Date.now() });
  mock.timers.setTime(T0 + 72 * HOUR);
  setFacebookSwitch(db, true, { now: Date.now() });
  for (const p of posts) {
    assert.equal((await run(db, settings, p.fb, adapters)).skipped, 'Skipped while Facebook was off');
    assert.equal((await run(db, settings, p.ig, adapters)).state, 'published', 'Instagram goes out late under the window policy, as today');
  }
  assert.equal(calls.facebook.length, 0, 'not one Facebook call');
  assert.equal(calls.instagram.length, 3);
  for (const p of posts) assert.equal(skippedWhileOff(db, db.get('SELECT * FROM posts WHERE id = ?', p.fb)), true, 'the list can show it as skipped');
});

test('a Facebook slot after the flip-back publishes normally', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const future = await scheduleBoth(db, settings, T0 + 5 * DAY, 'After');
  setFacebookSwitch(db, false, { now: Date.now() });
  mock.timers.setTime(T0 + 3 * DAY);
  setFacebookSwitch(db, true, { now: Date.now() });
  mock.timers.setTime(T0 + 5 * DAY);
  assert.equal((await run(db, settings, future.fb, adapters)).state, 'published');
  assert.equal(calls.facebook.length, 1);
  assert.equal(state(db, future.fb).state, 'published');
  assert.equal(skippedWhileOff(db, db.get('SELECT * FROM posts WHERE id = ?', future.fb)), false);
});

test('a slot that was scheduled before the switch went off but runs while it is off is skipped too', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const slot = T0 + HOUR;
  const { fb } = await scheduleBoth(db, settings, slot, 'Edge');
  mock.timers.setTime(slot);
  setFacebookSwitch(db, false, { now: Date.now() });
  assert.equal((await run(db, settings, fb, adapters)).skipped, 'Skipped while Facebook was off');
  assert.equal(calls.facebook.length, 0);
});

test('rescheduled to a later time after the flip-back, a skipped post publishes at the new time', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const { calls, adapters } = counting();
  const slot = T0 + 30 * HOUR;
  const { itemId, fb } = await scheduleBoth(db, settings, slot, 'Again');
  setFacebookSwitch(db, false, { now: Date.now() });
  mock.timers.setTime(slot);
  await run(db, settings, fb, adapters);
  mock.timers.setTime(T0 + 3 * DAY);
  setFacebookSwitch(db, true, { now: Date.now() });
  const [again] = schedulePublishing(db, settings, itemId, { platforms: ['facebook'], at: iso(T0 + 4 * DAY) });
  assert.equal(again, fb, 'the same post is scheduled again');
  mock.timers.setTime(T0 + 4 * DAY);
  assert.equal((await run(db, settings, fb, adapters)).state, 'published');
  assert.equal(calls.facebook.length, 1);
});
