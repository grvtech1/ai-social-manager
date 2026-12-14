// W0.5 follow-ups: the switch is checked again at the last moment before anything is sent (a flip while the publish step
// was verifying must still stop it), scheduling a Facebook post for now is refused while it is off, and the digest to
// the phone does not call a post that was skipped on purpose a "post problem".
import './helpers.js';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { isFacebookOn, setFacebookSwitch } from '../src/publishing/facebook-switch.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { updateSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

function rig() {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'], missedPolicy: 'publish_if_within_window', missedGraceMinutes: 30, lateWindowHours: 48 } });
  saveAccount(db, 'facebook', { status: 'connected' });
  saveAccount(db, 'instagram', { status: 'connected' });
  return { db, settings };
}

async function approvedItem(db, settings, title) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item;
}

test('a flip to off after the first check but before the upload stops the Facebook upload (nothing sent, attempt ends "skipped")', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const item = await approvedItem(db, settings, 'Race');
  const [id] = schedulePublishing(db, settings, item.id, { platforms: ['facebook'], at: iso(T0 + HOUR) });
  mock.timers.setTime(T0 + 2 * HOUR); // 60 min late: the "late by" line is logged after the first check, before the upload
  let calls = 0;
  const adapters = { facebook: async () => { calls += 1; return { remoteId: 'fb1', url: 'https://example.test/fb1', state: 'published' }; } };
  const log = (msg) => { if (/late by/.test(String(msg))) setFacebookSwitch(db, false, { now: Date.now() }); };
  const r = await publishPost({ db, secrets: null, settings, postId: id, adapters, log });
  assert.equal(r.skipped, 'Skipped while Facebook was off');
  assert.equal(calls, 0, 'the Facebook adapter was never called');
  const post = db.get('SELECT state, last_error FROM posts WHERE id = ?', id);
  assert.equal(post.state, 'missed');
  assert.match(post.last_error, /^Skipped while Facebook was off/);
  assert.equal(db.get('SELECT outcome FROM publish_attempts WHERE post_id = ?', id).outcome, 'skipped');
  assert.equal(getItem(db, item.id).state, 'approved', 'the video is not left "uploading"');
});

test('the same flip does not stop an Instagram upload', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const item = await approvedItem(db, settings, 'Insta');
  const [id] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'], at: iso(T0 + HOUR) });
  mock.timers.setTime(T0 + 2 * HOUR);
  let calls = 0;
  const adapters = { instagram: async () => { calls += 1; return { remoteId: 'ig1', url: 'https://example.test/ig1', state: 'published' }; } };
  const log = (msg) => { if (/late by/.test(String(msg))) setFacebookSwitch(db, false, { now: Date.now() }); };
  assert.equal((await publishPost({ db, secrets: null, settings, postId: id, adapters, log })).state, 'published');
  assert.equal(calls, 1);
});

test('scheduling a Facebook post for now is refused while the switch is off, and nothing is created', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const item = await approvedItem(db, settings, 'Now');
  setFacebookSwitch(db, false, { now: Date.now() });
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['facebook', 'instagram'] }), /Post to Facebook is off/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM posts').n, 0, 'the refusal is all-or-nothing');
  assert.equal(isFacebookOn(db), false);
});

test('while off, a future Facebook slot may still be scheduled, and Instagram for now is not affected', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, settings } = rig();
  const item = await approvedItem(db, settings, 'Later');
  setFacebookSwitch(db, false, { now: Date.now() });
  const [fb] = schedulePublishing(db, settings, item.id, { platforms: ['facebook'], at: iso(T0 + 24 * HOUR) });
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', fb).state, 'scheduled');
  const other = await approvedItem(db, settings, 'Insta now');
  assert.equal(schedulePublishing(db, settings, other.id, { platforms: ['instagram'] }).length, 1);
});

test('the digest does not list a post skipped on purpose as a post problem, but still lists a real failure', async () => {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '77777' } } }, 'test');
  const settings = settingsFor(db);
  const cursor = new Date(Date.now() - 120_000).toISOString();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)", JSON.stringify({ cursor, pairedAt: cursor }), nowIso());
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();
  for (const [title, error] of [['Skipped video', 'Skipped while Facebook was off. Nothing was sent to Facebook.'], ['Broken video', 'Facebook refused the upload']]) {
    const cid = newId('cnt');
    db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, 's', 'p', 'approved', ?, ?)", cid, title, at, at);
    db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, last_error, created_at, updated_at) VALUES (?, ?, 'facebook', 'v', 'a', ?, 'publish', ?, ?, ?, ?)",
      newId('post'), cid, error.startsWith('Skipped') ? 'missed' : 'failed', at, error, at, at);
  }
  const calls = [];
  const service = createTelegramService({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings,
    log: { warn() {}, error() {} }, client: { call: async (method, params) => { calls.push({ method, params }); return {}; } }, alertEveryMs: 9_999_999 });
  service.start({ poll: false });
  await service.checkAlerts();
  service.stop();
  const sent = calls.filter((c) => c.method === 'sendMessage').map((c) => c.params.text).join('\n');
  assert.match(sent, /Broken video/);
  assert.doesNotMatch(sent, /Skipped video/);
});
