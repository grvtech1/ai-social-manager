// "Set aside" (31 Dec): unfinished work leaves Home and Videos on his press only, nothing about it changes, one press or
// any new activity brings it back. Made-up titles; no ffmpeg, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { asideOf, setAside, bringBack } from '../src/content/set-aside.js';
import { createTelegramService } from '../src/notify/telegram.js';

const LATER = '2099-01-01T00:00:00.000Z';

const LONG_AGO = '2026-10-01T10:00:00.000Z';
const NOW = new Date('2026-12-31T10:00:00.000Z');

function piece(db, { state = 'scripted', at = LONG_AGO, scheduledAt = null, version = 'v1' } = {}) {
  const item = createContentItem(db, { title: 'Made-up piece', series: 'ai-in-30', pillar: 'tutorial', state });
  db.run('UPDATE content_items SET state = ?, current_version_id = ?, scheduled_at = ?, created_at = ?, updated_at = ? WHERE id = ?', state, version, scheduledAt, at, at, item.id);
  return item.id;
}
const rowOf = (db, id) => db.get('SELECT * FROM content_items WHERE id = ?', id);
const listed = (db) => db.all("SELECT * FROM content_items WHERE state != 'cancelled'");
const of = (db, id) => asideOf(db, listed(db), NOW).get(id);
const at = (db, id) => of(db, id)?.at ?? null;
const readRow = (db) => JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'set_aside'").value_json);
const file = (db, contentId, kind, at = nowIso()) => db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, created_at) VALUES (?, ?, 'x', 'user_upload', 'owned', ?, ?)", newId('ast'), kind, contentId, at);
const job = (db, contentId, status) => db.run("INSERT INTO jobs (id, type, status, payload_json, run_after, created_at, updated_at) VALUES (?, 'content.render', ?, ?, ?, ?, ?)", newId('job'), status, JSON.stringify({ contentId }), nowIso(), nowIso(), nowIso());

test('set aside and brought back: the piece itself is never changed', () => {
  const db = freshDb('aside');
  const id = piece(db, { scheduledAt: '2026-10-05T09:00:00.000Z' });
  file(db, id, 'take_video', LONG_AGO);
  const before = rowOf(db, id);
  assert.equal(at(db, id), null, 'nothing is aside without his press');
  setAside(db, [id], { [id]: '2026-10-05' }); // the row showed its old plan date
  assert.ok(at(db, id));
  assert.deepEqual(rowOf(db, id), before);
  bringBack(db, [id]);
  assert.equal(at(db, id), null);
  assert.deepEqual(rowOf(db, id), before);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM assets WHERE content_id = ?', id).n, 1);
});

test('it comes back by itself the moment anything happens to it', () => {
  const db = freshDb('aside-back');
  const [running, edited, moved, recorded, still] = [piece(db), piece(db), piece(db), piece(db), piece(db)];
  setAside(db, [running, edited, moved, recorded, still]);
  job(db, running, 'queued');
  db.run("UPDATE content_items SET current_version_id = 'v2' WHERE id = ?", edited);
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", moved);
  file(db, recorded, 'audio_narration', '2099-01-01T00:00:00.000Z');
  db.run('UPDATE content_items SET updated_at = ? WHERE id = ?', nowIso(), still); // a background touch alone is not activity
  for (const id of [running, edited, moved, recorded]) assert.equal(at(db, id), null, id);
  assert.ok(at(db, still));
});

test('a saved change in Edit and a job that failed after the press count as something happening', () => {
  const db = freshDb('aside-edit');
  db.run('PRAGMA foreign_keys = OFF'); // the versions of these made-up pieces have no rows of their own
  const draft = (id, when, cursor = 1) => db.run("INSERT INTO edit_drafts (content_id, base_version_id, rev, project_json, base_json, commands_json, cursor, updated_at) VALUES (?, 'v1', 1, '{}', '{}', '[]', ?, ?)", id, cursor, when);
  const failedJob = (id, when) => db.run("INSERT INTO jobs (id, type, status, payload_json, run_after, created_at, updated_at) VALUES (?, 'content.script', 'failed', ?, ?, ?, ?)", newId('job'), JSON.stringify({ contentId: id }), when, when, when);
  const [edited, stopped, before, working, undone] = [piece(db), piece(db), piece(db), piece(db), piece(db)];
  failedJob(before, LONG_AGO);
  setAside(db, [edited, stopped, before]);
  draft(edited, '2099-01-01T00:00:00.000Z');
  failedJob(stopped, '2099-01-01T00:00:00.000Z');
  assert.equal(at(db, edited), null);
  assert.equal(at(db, stopped), null);
  assert.ok(at(db, before), 'a job that had failed before his press does not bring it back');
  draft(working, '2026-12-30T10:00:00.000Z');
  draft(undone, '2026-12-30T10:00:00.000Z', 0);
  assert.equal(of(db, working).old, false, 'edited yesterday');
  assert.equal(of(db, undone).old, true, 'every change undone: nothing saved');
});

test('anything that happened after his press ends the mark for good, also when it goes away again', () => {
  const db = freshDb('aside-over');
  db.run('PRAGMA foreign_keys = OFF');
  const post = (id, contentId, state, when) => db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', 'v1', 'a', ?, 'auto', ?, ?)", id, contentId, state, when, when);
  const run = (type, payload, status, key = null) => db.run('INSERT INTO jobs (id, type, status, payload_json, run_after, created_at, updated_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', newId('job'), type, status, JSON.stringify(payload), LATER, LATER, LATER, key);
  const [rendered, cancelled, dated, retried, quiet, looked] = Array.from({ length: 6 }, () => piece(db));
  post('p_old', retried, 'failed', LONG_AGO);
  setAside(db, [rendered, cancelled, dated, retried, quiet, looked]);

  db.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES ('r9', ?, 'v1', 'succeeded', ?)", rendered, LATER);
  post('p2', cancelled, 'cancelled', LATER); // a schedule that was cancelled
  db.run("UPDATE content_items SET scheduled_at = '2099-01-20T09:00:00.000Z' WHERE id = ?", dated);
  run('publish.post', { postId: 'p_old' }, 'failed'); // a retried post names no video, only the post
  run('content.qc', { contentId: looked }, 'succeeded', 'qc:looked:x'); // the app's own re-check is not activity

  for (const id of [rendered, cancelled, dated, retried]) assert.equal(at(db, id), null, id);
  assert.ok(at(db, quiet), 'nothing happened: still aside');
  assert.ok(at(db, looked));

  db.run("DELETE FROM renders WHERE id = 'r9'");
  db.run("DELETE FROM posts WHERE id = 'p2'");
  db.run('UPDATE content_items SET scheduled_at = NULL WHERE id = ?', dated);
  db.run("DELETE FROM jobs WHERE type = 'publish.post'");
  for (const id of [rendered, cancelled, dated, retried]) assert.equal(at(db, id), null, `${id} does not go back into hiding`);
});

test('a cloud run counts as busy, and a plan date his page did not show refuses the press', () => {
  const db = freshDb('aside-press');
  const [cloudy, dated] = [piece(db), piece(db, { scheduledAt: '2026-10-09T09:00:00.000Z' })];
  db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES ('b1', 'kaggle', 'running', ?, ?, ?)", JSON.stringify([cloudy]), nowIso(), nowIso());
  assert.equal(of(db, cloudy).canSetAside, false);
  assert.throws(() => setAside(db, [cloudy]), (e) => e.code === 'conflict');
  assert.throws(() => setAside(db, [dated]), (e) => e.code === 'conflict', 'an old tab: it showed no date');
  setAside(db, [dated], { [dated]: '2026-10-09' });
  assert.ok(at(db, dated));
  db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES ('b2', 'kaggle', 'failed', ?, ?, ?)", JSON.stringify([dated]), LATER, LATER);
  assert.equal(at(db, dated), null, 'a cloud run that failed is something that happened too');
});

test('a video the app is making is never put aside: an AI clip run, an AI voice run, and a job that names only its file', () => {
  const db = freshDb('aside-runs');
  db.run('PRAGMA foreign_keys = OFF');
  const [clips, voice, facebook] = [piece(db), piece(db), piece(db)];
  const run = (table, id, contentId, status) => {
    const more = db.all(`PRAGMA table_info(${table})`).filter((c) => c.notnull && c.dflt_value === null && !['id', 'content_id', 'status', 'created_at', 'updated_at'].includes(c.name)).map((c) => c.name);
    db.run(`INSERT INTO ${table} (id, content_id, status, created_at, updated_at${more.map((n) => `, ${n}`).join('')}) VALUES (?, ?, ?, ?, ?${more.map(() => ", '1'").join('')})`, id, contentId, status, LATER, LATER);
  };
  run('ai_clip_runs', 'clip1', clips, 'processing');
  run('voice_runs', 'voice1', voice, 'transliterating');
  db.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES ('fb', ?, 'v1', 'succeeded', ?)", facebook, LONG_AGO);
  db.run("INSERT INTO jobs (id, type, status, payload_json, run_after, created_at, updated_at) VALUES ('j_fb', 'content.fb_version', 'running', ?, ?, ?, ?)", JSON.stringify({ renderId: 'fb' }), LATER, LATER, LATER);
  for (const id of [clips, voice, facebook]) {
    assert.equal(of(db, id).canSetAside, false, id);
    assert.equal(of(db, id).old, false, id);
    assert.throws(() => setAside(db, [id]), (e) => e.code === 'conflict');
  }
  db.run("UPDATE ai_clip_runs SET status = 'failed', updated_at = ?", LONG_AGO);
  setAside(db, [clips]);
  assert.ok(at(db, clips));
  db.run('UPDATE ai_clip_runs SET updated_at = ?', LATER);
  assert.equal(at(db, clips), null, 'a run that ended after his press is something that happened');
});

test('"Set aside old ones" never takes a video he approved, and a video still planned cannot be put aside at all', () => {
  const db = freshDb('aside-ready');
  const [ready, soon] = [piece(db, { state: 'approved' }), piece(db, { scheduledAt: '2099-01-09T09:00:00.000Z' })];
  assert.deepEqual([of(db, ready).old, of(db, ready).canSetAside], [false, true], 'only one by one, by his own press');
  assert.throws(() => setAside(db, [ready], {}, { onlyOld: true }), (e) => e.code === 'conflict');
  setAside(db, [ready]);
  assert.ok(at(db, ready));
  assert.equal(of(db, soon).canSetAside, false);
  assert.throws(() => setAside(db, [soon], { [soon]: '2099-01-09' }), (e) => e.code === 'conflict' && /plan/.test(e.message));
});

test('a note he wrote on the video counts as touching it', () => {
  const db = freshDb('aside-note');
  const [noted, quiet] = [piece(db), piece(db)];
  const note = (id, when) => db.run("INSERT INTO feedback (id, content_id, source, created_at) VALUES (?, ?, 'note', ?)", newId('fb'), id, when);
  note(noted, '2026-12-30T10:00:00.000Z');
  assert.equal(of(db, noted).old, false, 'a note from yesterday');
  setAside(db, [quiet]);
  note(quiet, LATER);
  assert.equal(at(db, quiet), null);
});

test("the app's own re-check never ends a mark, also while it runs; work that only runs shows the piece and keeps the mark until it ends", () => {
  const db = freshDb('aside-recheck');
  const [seen, working] = [piece(db), piece(db)];
  setAside(db, [seen, working]);
  db.run("INSERT INTO jobs (id, type, payload_json, status, idempotency_key, run_after, created_at, updated_at) VALUES ('q1', 'content.qc', ?, 'queued', 'qc:looked:a', ?, ?, ?)", JSON.stringify({ contentId: seen }), LATER, LATER, LATER);
  db.run("INSERT INTO jobs (id, type, payload_json, status, idempotency_key, run_after, created_at, updated_at) VALUES ('q2', 'content.qc', ?, 'running', 'k2', ?, ?, ?)", JSON.stringify({ contentId: working }), LATER, LATER, LATER);
  assert.ok(at(db, seen), 'opening a page is not work');
  assert.equal(at(db, working), null, 'he sees what the app works on');
  assert.ok(readRow(db)[working], 'but nothing is taken away for a job that may leave no trace');
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = 'q2'");
  assert.equal(at(db, working), null);
  assert.equal(readRow(db)[working], undefined, 'it ended: the mark is gone for good');
});

test('a database that cannot be written (a full disk, a copy) still shows the list', () => {
  const db = freshDb('aside-readonly');
  const id = piece(db);
  setAside(db, [id]);
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", id);
  db.run('PRAGMA query_only = 1');
  assert.equal(at(db, id), null);
  db.run('PRAGMA query_only = 0');
});

test('"Set aside old ones" refuses all when one of them was worked on since the list was shown', () => {
  const db = freshDb('aside-stale');
  const [old, edited] = [piece(db), piece(db)];
  file(db, edited, 'take_video', nowIso());
  assert.throws(() => setAside(db, [old, edited], {}, { onlyOld: true }), (e) => e.code === 'conflict');
  assert.equal(at(db, old), null);
  setAside(db, [old], {}, { onlyOld: true });
  setAside(db, [edited]);
  assert.ok(at(db, old) && at(db, edited), 'one by one he may set aside what he likes');
});

test('refused, all or none: a running job, a posted or a published piece, an unknown id, an empty list', () => {
  const db = freshDb('aside-no');
  const [fine, busy, out, posted] = [piece(db), piece(db), piece(db, { state: 'published' }), piece(db, { state: 'approved' })];
  job(db, busy, 'running');
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('p1', ?, 'youtube', 'v1', 'a', 'scheduled', 'auto', ?, ?)", posted, nowIso(), nowIso());
  assert.throws(() => setAside(db, [fine, busy]), (e) => e.code === 'conflict');
  assert.equal(at(db, fine), null);
  assert.throws(() => setAside(db, [out]), (e) => e.code === 'conflict');
  assert.throws(() => setAside(db, [posted]), (e) => e.code === 'conflict');
  assert.throws(() => setAside(db, ['cnt_nope']), (e) => e.code === 'not_found');
  assert.throws(() => setAside(db, []), (e) => e.code === 'validation_failed');
  assert.equal(of(db, out), null);
  assert.equal(of(db, posted), null);
});

test('what stands on a piece is said, and only untouched pieces with nothing ahead are "old"', () => {
  const db = freshDb('aside-old');
  const plain = piece(db);
  const planned = piece(db, { scheduledAt: '2027-01-09T09:00:00.000Z' });
  const slotted = piece(db);
  db.run("INSERT INTO calendar_slots (id, date, pillar, title, kind, content_id, created_at, updated_at) VALUES ('s1', '2026-11-03', 'tutorial', 't', 'post', ?, ?, ?)", slotted, LONG_AGO, LONG_AGO);
  const fresh = piece(db, { at: '2026-12-20T10:00:00.000Z' });
  const newFile = piece(db);
  file(db, newFile, 'take_video', '2026-12-29T10:00:00.000Z');
  const ready = piece(db, { state: 'review_required', version: 'vr' });
  db.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES ('r1', ?, 'vr', 'succeeded', ?)", ready, LONG_AGO);
  assert.deepEqual(of(db, plain), { at: null, canSetAside: true, old: true, planned: null, ready: false, recording: false });
  assert.deepEqual(of(db, planned), { at: null, canSetAside: false, old: false, planned: '2027-01-09', ready: false, recording: false });
  assert.deepEqual([of(db, slotted).old, of(db, slotted).planned], [true, '2026-11-03']);
  assert.equal(of(db, fresh).old, false);
  assert.deepEqual([of(db, newFile).old, of(db, newFile).recording], [false, true]);
  assert.equal(of(db, ready).ready, true);
});

test('the Telegram counts and queue leave set-aside videos out, as Home does', async () => {
  const db = freshDb('aside-telegram');
  const [, gone] = [piece(db, { state: 'review_required' }), piece(db, { state: 'review_required' })];
  setAside(db, [gone]);
  const sent = [];
  const tg = createTelegramService({
    db, secrets: { has: () => true, get: async () => '123456:ABC' }, getSettings: () => settingsFor(db), log: { info() {}, warn() {}, error() {} },
    client: { call: async (method, params = {}) => { sent.push(params.text); return method === 'getMe' ? { username: 'my_test_bot' } : { message_id: 1 }; } },
  });
  const { pairing } = await tg.pair();
  const say = (text) => tg.handleUpdate({ update_id: 1, message: { chat: { id: 111, type: 'private' }, text } });
  await say(`/start ${pairing.code}`);
  await say('/status');
  assert.match(sent.at(-1), /In review: 1 /);
  await say('/queue');
  assert.match(sent.at(-1), /^1 waiting for review/);
});

// ── the routes ───────────────────────────────────────────────────────────────
async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: null });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await res.json();
    return { status: res.status, data: json.data };
  };
}

test('the routes: his press sets aside and brings back; the list says which; an aside piece is listed beyond the row limit', async (t) => {
  const db = freshDb('aside-api');
  const call = await serve(t, db, settingsFor(db));
  const old = piece(db);
  for (let i = 0; i < 200; i += 1) piece(db, { at: '2026-12-30T10:00:00.000Z' });
  assert.equal((await call('POST', '/api/set-aside', { ids: [old] })).status, 200);
  const list = (await call('GET', '/api/content')).data;
  const found = list.find((v) => v.id === old);
  assert.ok(found?.aside.at, 'still there to bring back');
  assert.equal(list.length, 201);
  assert.equal((await call('POST', '/api/bring-back', { ids: [old] })).status, 200);
  assert.equal((await call('GET', '/api/content')).data.some((v) => v.id === old), false, 'back in its own place, past the limit');
});
