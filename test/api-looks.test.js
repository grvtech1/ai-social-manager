// P1B B3: GET /api/content/:id/looks, PUT /api/content/:id/looks/:lineId, POST /api/content/:id/looks/plan (src/web/api-looks.js).
// The key rule: a look is never part of the script version, so none of these writes a version or touches an approval.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { phoneBlocked } from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { addVersion, currentVersion, getItem } from '../src/content/store.js';
import { AI_LOOKS, LOOK_KEYS } from '../src/looks/catalog.js';
import { madeAsOf } from '../src/looks/service.js';
import { seedItem, quiet } from './p1b-fixtures.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8'));
const STALE = "This line's look changed in another window. Reload.";

/** Calls one route as the server does: the reply, or the error envelope the server sends for a refusal. */
async function call(router, method, url, body, { phone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = phone;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

/** A video with a script: the second scene is a big-number card (it plans as Text card), the others show his face. */
function setup() {
  const db = freshDb('looks-api');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings);
  const base = currentVersion(db, item.id).package;
  // Lines s1, s2, ...: the ids the Script screen's fixture uses (the seed names its first scene "hook").
  const scenes = base.scenes.map((s, i) => ({ ...s, id: `s${i + 1}`, ...(i === 1 ? { broll: { kind: 'motion', motion: { type: 'big', value: 'Tasks' } } } : {}) }));
  // A video with his face (a camera presenter): its plain scenes plan as Your face. Without a presenter the app makes a full AI video.
  const presenter = { ...(base.presenter ?? {}), mode: 'camera' };
  addVersion(db, item.id, { ...base, scenes, presenter }, { createdBy: 'test', note: 'A card' });
  const router = createRouter();
  registerLooks(router, { db, getSettings: () => settings, log: quiet });
  const get = async (opts, query = '') => (await call(router, 'GET', `/api/content/${item.id}/looks${query}`, undefined, opts)).body.data;
  return { db, settings, item, router, get, lineCount: scenes.length, base: { ...base, scenes, presenter } };
}
const counts = (db, id) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n,
  current: getItem(db, id).current_version_id,
  approved: getItem(db, id).approved_version_id,
  revoked: db.all('SELECT id, revoked_at FROM approvals WHERE content_id = ? ORDER BY id', id),
  jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
});
const approve = (f) => {
  const v = currentVersion(f.db, f.item.id);
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', v.id, f.item.id);
  f.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', ?)", f.item.id, v.id, new Date().toISOString());
};

// ---- GET ----

test('GET: recordNext says that recording is the next step, only for his camera or photo with nothing recorded yet', async () => {
  const f = setup();
  const as = async (mode) => { addVersion(f.db, f.item.id, { ...f.base, presenter: { mode } }, { createdBy: 'test', note: mode }); return (await f.get()).recordNext; };
  assert.equal(await as('camera'), true);
  assert.equal(await as('photo'), true);
  for (const mode of ['none', 'avatar', 'animated']) assert.equal(await as(mode), false, mode);
  await as('camera');
  const state = (s) => f.db.run('UPDATE content_items SET state = ? WHERE id = ?', s, f.item.id);
  for (const s of ['rendered', 'review_required', 'approved', 'published']) { state(s); assert.equal((await f.get()).recordNext, false, `${s}: the video is made, recording is not the next step`); }
  state('scripted');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, voice_consent, content_id, created_at, meta_json) VALUES ('ast_madeup_take', 'take_video', 'made-up.mp4', 'made-up.mp4', 'own', 'own', 1, 1, ?, ?, '{}')", f.item.id, new Date().toISOString());
  assert.equal((await f.get()).recordNext, false, 'a take is saved: the next step is not recording any more');
});

test('GET: the { ok, data, error } envelope, the script, a line for each scene with no look before plan', async () => {
  const f = setup();
  const reply = await call(f.router, 'GET', `/api/content/${f.item.id}/looks`);
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body).sort(), ['data', 'error', 'ok']);
  assert.equal(reply.body.ok, true);
  assert.equal(reply.body.error, null);
  const d = reply.body.data;
  assert.deepEqual(d.script, { state: 'ready', error: null, jobId: null });
  assert.equal(d.lineCount, f.lineCount);
  assert.equal(d.lines.length, f.lineCount);
  assert.equal(d.unplanned, f.lineCount);
  assert.equal(d.title, f.base.topic.title);
  assert.equal(d.lang, f.base.language);
  assert.ok(Number.isInteger(d.seconds) && d.seconds > 0);
  assert.deepEqual(d.lines.map((l) => l.n), d.lines.map((_, i) => i + 1));
  assert.equal(d.lines[0].at, 0);
  assert.ok(d.lines.every((l, i) => i === 0 || l.at >= d.lines[i - 1].at));
  for (const line of d.lines) {
    assert.equal(line.look, null);
    assert.equal(line.source, null);
    assert.equal(line.rev, 0);
    assert.equal(line.pickId, null);
    assert.deepEqual(line.frame, { kind: 'none', url: null, text: null, real: false });
  }
  assert.deepEqual(d.looks.map((l) => l.key), LOOK_KEYS);
  assert.ok(d.looks.every((l) => Object.keys(l).sort().join() === 'key,label,mixable,tag'));
  assert.equal(d.looks.find((l) => l.key === 'riso').label, 'Paper drawing');
});

test('GET: the real answer has exactly the keys of the front end\'s fixture (test/fixtures/v5-script-looks.json)', async () => {
  const f = setup();
  await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  const real = await f.get(undefined, '?hooks=answers'); // the Script screen asks for each hook's answer and why
  const want = FIXTURE.data;
  const keys = (o) => Object.keys(o).sort();
  assert.deepEqual(keys(real), keys(want));
  assert.deepEqual(keys(real.script), keys(want.script));
  assert.deepEqual(keys(real.lines[0]), keys(want.lines[0]));
  assert.deepEqual(keys(real.lines[0].frame), keys(want.lines[0].frame));
  assert.deepEqual(keys(real.hooks[0]), keys(want.hooks[0]));
  assert.deepEqual(keys(real.hookPick), keys(want.hookPick));
  assert.deepEqual(keys(real.looks[0]), keys(want.looks[0]));
  assert.deepEqual(real.looks, want.looks, 'the look list is the same as the fixture\'s');
  // value kinds the front end relies on
  assert.ok(FIXTURE.data.lines.every((l) => typeof l.lineId === 'string' && typeof l.rev === 'number'));
  assert.ok(real.lines.every((l) => typeof l.lineId === 'string' && Number.isInteger(l.rev) && ['take', 'page', 'card', 'sample', 'none'].includes(l.frame.kind)));
  assert.ok(real.lines.every((l) => l.source === null || ['ai', 'owner'].includes(l.source)));
  assert.equal(typeof real.canWrite, 'boolean');
  assert.ok(['ai', 'face'].includes(real.madeAs));
});

test('POST plan on a full AI video (presenter mode none): madeAs ai and no line planned as Your face (a Text card instead)', async () => {
  const f = setup();
  addVersion(f.db, f.item.id, { ...f.base, presenter: { ...(f.base.presenter ?? {}), mode: 'none' } }, { createdBy: 'test', note: 'Full AI' });
  const reply = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  assert.equal(reply.status, 200);
  const d = await f.get();
  assert.equal(d.madeAs, 'ai');
  assert.equal(d.unplanned, 0);
  assert.ok(d.lines.every((l) => l.look !== 'face'), `looks: ${d.lines.map((l) => l.look).join(',')}`);
  assert.ok(d.lines.some((l) => l.look === 'text' && l.reason === 'This video has no face, so a card shows this line.'));
});

test('madeAsOf follows the app rule presenterMode: no presenter, no mode or mode none is a full AI video', () => {
  const cases = [[null, 'ai'], [{}, 'ai'], [{ presenter: {} }, 'ai'], [{ presenter: { look: 'x' } }, 'ai'], [{ presenter: { mode: null } }, 'ai'],
    [{ presenter: { mode: 'none' } }, 'ai'], [{ presenter: { mode: 'camera' } }, 'face'], [{ presenter: { mode: 'avatar' } }, 'face']];
  for (const [pkg, want] of cases) assert.equal(madeAsOf(pkg), want, JSON.stringify(pkg));
});

test('GET: three hooks with checks, the standing one marked, the writer\'s reason as the hook note', async () => {
  const f = setup();
  const d = await f.get();
  assert.equal(d.hooks.length, 3);
  assert.deepEqual(d.hooks.map((h) => h.index), [0, 1, 2]);
  assert.deepEqual(d.hooks.map((h) => h.chosen), [false, true, false]);
  assert.ok(d.hooks.every((h) => h.checksTotal === 4 && h.checksPassed >= 0 && h.checksPassed <= 4 && typeof h.overTime === 'boolean'));
  assert.equal(d.hooks[0].overTime, true, 'the long first hook takes more than 3 s to say');
  assert.deepEqual(d.hookPick, { reason: f.base.hookRationale, undoId: null });
});

test('GET: once he chose a hook himself there is no AI note', async () => {
  const f = setup();
  const base = currentVersion(f.db, f.item.id).package;
  addVersion(f.db, f.item.id, base, { createdBy: 'owner', note: 'Hook changed to option 2', actor: 'owner' });
  assert.equal((await f.get()).hookPick, null);
});

test('GET: a hook he chose before a new script was written does not hide the AI note of the new one', async () => {
  const f = setup();
  const base = currentVersion(f.db, f.item.id).package;
  addVersion(f.db, f.item.id, base, { createdBy: 'owner', note: 'Hook changed to option 2', actor: 'owner' });
  assert.equal((await f.get()).hookPick, null);
  addVersion(f.db, f.item.id, base, { createdBy: 'ai:test', note: 'Regenerated: shorter' });
  assert.deepEqual((await f.get()).hookPick, { reason: base.hookRationale, undoId: null });
  addVersion(f.db, f.item.id, base, { createdBy: 'owner', note: 'Hook changed to option 3', actor: 'owner' });
  assert.equal((await f.get()).hookPick, null, 'a choice made after the new script counts again');
  addVersion(f.db, f.item.id, base, { createdBy: 'ai:test', note: 'Script drafted' });
  assert.notEqual((await f.get()).hookPick, null);
});

test('GET: the hook note is plain: the app\'s technical note becomes one sentence, a long reason is cut at 200', async () => {
  const f = setup();
  const base = currentVersion(f.db, f.item.id).package;
  const note = 'App picked hook 2: in scene 1 it passes the QC hook checks (hook 1 warned on hook.length, hook.matches). Warning opener.';
  addVersion(f.db, f.item.id, { ...base, hookRationale: note }, { createdBy: 'ai:test', note: 'Script drafted' });
  assert.deepEqual((await f.get()).hookPick, { reason: 'The AI chose a hook that passes the hook checks.', undoId: null });
  addVersion(f.db, f.item.id, { ...base, hookRationale: `Good short opener. ${'y'.repeat(280)}` }, { createdBy: 'ai:test', note: 'Script drafted' });
  const { reason } = (await f.get()).hookPick;
  assert.equal([...reason].length, 200);
  assert.ok(reason.startsWith('Good short opener. yyy'));
});

test('GET: an unknown video is a 404 envelope', async () => {
  const f = setup();
  const reply = await call(f.router, 'GET', '/api/content/cnt_nope/looks');
  assert.equal(reply.status, 404);
  assert.equal(reply.body.ok, false);
  assert.equal(reply.body.data, null);
});

test('GET: canWrite is true at the laptop and false from the phone (the phone still reads)', async () => {
  const f = setup();
  assert.equal((await f.get()).canWrite, true);
  const phone = await call(f.router, 'GET', `/api/content/${f.item.id}/looks`, undefined, { phone: true });
  assert.equal(phone.status, 200);
  assert.equal(phone.body.data.canWrite, false);
  assert.equal(phone.body.data.lines.length, f.lineCount);
});

test('GET: a video with no script yet shows state none, no lines, and the look list', async () => {
  const db = freshDb('looks-api');
  const { createContentItem } = await import('../src/content/store.js');
  const item = createContentItem(db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const router = createRouter();
  registerLooks(router, { db, getSettings: () => settingsFor(db), log: quiet });
  const d = (await call(router, 'GET', `/api/content/${item.id}/looks`)).body.data;
  assert.deepEqual(d.script, { state: 'none', error: null, jobId: null });
  // canWrite is only "not the phone": the screen's Write the script and Try again buttons need it with no script yet
  assert.deepEqual([d.lines, d.hooks, d.hookPick, d.seconds, d.lineCount, d.unplanned, d.canWrite], [[], [], null, null, 0, 0, true]);
  assert.equal((await call(router, 'GET', `/api/content/${item.id}/looks`, undefined, { phone: true })).body.data.canWrite, false);
  assert.equal(d.title, 'No script');
  assert.equal(d.looks.length, 6);
  const put = await call(router, 'PUT', `/api/content/${item.id}/looks/s1`, { look: 'face', rev: 0 });
  assert.equal(put.status, 409);
  assert.equal((await call(router, 'POST', `/api/content/${item.id}/looks/plan`, {})).status, 409);
});

test('GET: writing and failed with no script keep canWrite true at the laptop (and false on the phone)', async () => {
  const db = freshDb('looks-api');
  const router = createRouter();
  registerLooks(router, { db, getSettings: () => settingsFor(db), log: quiet });
  const { createContentItem } = await import('../src/content/store.js');
  const { enqueue } = await import('../src/jobs/queue.js');
  for (const status of ['failed', 'running']) {
    const item = createContentItem(db, { title: status, series: 'ai-in-30', pillar: 'tutorial' });
    const j = enqueue(db, { type: 'content.script', payload: { contentId: item.id }, idempotencyKey: `k:${item.id}` });
    db.run('UPDATE jobs SET status = ?, last_error = ? WHERE id = ?', status, status === 'failed' ? 'Gemini answered 503' : null, j.id);
    const laptop = (await call(router, 'GET', `/api/content/${item.id}/looks`)).body.data;
    assert.equal(laptop.script.state, status === 'failed' ? 'failed' : 'writing');
    assert.equal(laptop.canWrite, true, status);
    assert.equal((await call(router, 'GET', `/api/content/${item.id}/looks`, undefined, { phone: true })).body.data.canWrite, false, status);
    // with no lines, a pick or a plan is a plain 409, not an error
    const put = await call(router, 'PUT', `/api/content/${item.id}/looks/s1`, { look: 'face', rev: 0 });
    assert.deepEqual([put.status, put.body.error.message], [409, 'There is no script yet.']);
    assert.equal((await call(router, 'POST', `/api/content/${item.id}/looks/plan`, {})).status, 409);
  }
});

test('GET: a video made from his recording is state recording with no lines; PUT and plan are a plain 409', async () => {
  const f = recordingVideo();
  const router = createRouter();
  registerLooks(router, { db: f.db, getSettings: () => f.settings, log: quiet });
  const d = (await call(router, 'GET', `/api/content/${f.id}/looks`)).body.data;
  assert.equal(d.script.state, 'recording');
  assert.deepEqual([d.lines, d.canWrite, d.lineCount], [[], true, 0]);
  assert.equal((await call(router, 'GET', `/api/content/${f.id}/looks`, undefined, { phone: true })).body.data.canWrite, false);
  const before = counts(f.db, f.id);
  const put = await call(router, 'PUT', `/api/content/${f.id}/looks/s1`, { look: 'face', rev: 0 });
  assert.equal(put.status, 409);
  assert.match(put.body.error.message, /Edit/);
  assert.equal((await call(router, 'POST', `/api/content/${f.id}/looks/plan`, {})).status, 409);
  assert.deepEqual(counts(f.db, f.id), before);
});

// ---- plan ----

test('plan: every line gets a look from what the scene shows, with a reason, one AI pick; a second plan does nothing', async () => {
  const f = setup();
  const reply = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  assert.equal(reply.status, 200);
  assert.equal(reply.body.data.planned, f.lineCount);
  assert.match(reply.body.data.pickId, /^pck_[a-z0-9]{10,20}$/);
  const d = await f.get();
  assert.equal(d.unplanned, 0);
  assert.deepEqual(d.lines.map((l) => l.look), d.lines.map((_, i) => (i === 1 ? 'text' : 'face')));
  for (const line of d.lines) {
    assert.ok(AI_LOOKS.includes(line.look));
    assert.equal(line.source, 'ai');
    assert.ok(line.reason.length > 0);
    assert.equal(line.rev, 1);
    assert.equal(line.pickId, reply.body.data.pickId);
  }
  assert.deepEqual(d.lines[1].frame, { kind: 'card', url: null, text: 'Tasks', real: true });
  assert.equal(d.lines[0].frame.kind, 'sample', 'no take anywhere: a sample of his face');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM ai_picks WHERE kind = 'look'").n, 1);
  const again = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  assert.deepEqual(again.body.data, { planned: 0, pickId: null });
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM ai_picks WHERE kind = 'look'").n, 1);
});

test('plan: his own pick is never changed; a call with no body works', async () => {
  const f = setup();
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'riso', rev: 0 });
  const reply = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`);
  assert.equal(reply.body.data.planned, f.lineCount - 1);
  const d = await f.get();
  assert.deepEqual([d.lines[0].look, d.lines[0].source, d.lines[0].pickId], ['riso', 'owner', null]);
});

test('plan: only an empty object is accepted', async () => {
  const f = setup();
  for (const body of [{ force: true }, { by: 'owner' }, [], '"x"', 'not json']) {
    const reply = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, body);
    assert.ok([400, 422].includes(reply.status), JSON.stringify(body));
    assert.equal(reply.body.ok, false);
  }
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0);
});

test('plan: an unknown video is a 404', async () => {
  const f = setup();
  assert.equal((await call(f.router, 'POST', '/api/content/cnt_nope/looks/plan', {})).status, 404);
});

test('after a rewrite, a line whose words changed shows no look and counts as unplanned; the others keep theirs', async () => {
  const f = setup();
  await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  const base = currentVersion(f.db, f.item.id).package;
  const scenes = base.scenes.map((s, i) => (i === 2 ? { ...s, narration: 'Ye bilkul nayi baat hai jo pehle kisi ne nahi boli thi.' } : s));
  addVersion(f.db, f.item.id, { ...base, scenes }, { createdBy: 'ai:test', note: 'Regenerated' });
  const d = await f.get();
  assert.equal(d.unplanned, 1);
  assert.deepEqual([d.lines[2].look, d.lines[2].source, d.lines[2].frame.kind], [null, null, 'none']);
  assert.equal(d.lines[2].rev, 1, 'its rev still lines up with the table, so a pick of his can be saved');
  assert.equal(d.lines[0].look, 'face');
  const replan = await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  assert.equal(replan.body.data.planned, 1);
  assert.equal((await f.get()).unplanned, 0);
});

// ---- PUT ----

test('PUT: his pick is saved at once, as his, with rev + 1 and no reason; the answer is the line as GET gives it', async () => {
  const f = setup();
  await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {});
  const reply = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: '3d', rev: 1 });
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body.data), ['line']);
  const { line } = reply.body.data;
  assert.deepEqual([line.lineId, line.look, line.source, line.reason, line.rev, line.pickId], ['s1', '3d', 'owner', '', 2, null]);
  assert.deepEqual(line.frame, { kind: 'sample', url: '/v5/looks/d3a.jpg', text: null, real: false });
  assert.deepEqual((await f.get()).lines[0], line);
});

test('PUT: he may pick any of the 6 looks, Paper drawing and 3D included', async () => {
  const f = setup();
  let rev = 0;
  for (const look of LOOK_KEYS) {
    const reply = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look, rev });
    assert.equal(reply.status, 200, look);
    assert.equal(reply.body.data.line.look, look);
    rev = reply.body.data.line.rev;
  }
});

test('PUT: the look already there is a no-op: 200, the same line, the rev stays', async () => {
  const f = setup();
  const first = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'clip', rev: 0 });
  const second = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'clip', rev: 1 });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.data, first.body.data);
  assert.equal(f.db.get("SELECT rev FROM line_looks WHERE line_id = 's1'").rev, 1);
});

test('PUT: a stale rev is a plain 409 and writes nothing', async () => {
  const f = setup();
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'clip', rev: 0 });
  for (const rev of [0, 5]) {
    const reply = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'face', rev });
    assert.equal(reply.status, 409, `rev ${rev}`);
    assert.equal(reply.body.ok, false);
    assert.equal(reply.body.error.code, 'conflict');
    assert.equal(reply.body.error.message, STALE);
  }
  // a stale rev with the look already there is stale too: he must reload
  assert.equal((await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'clip', rev: 0 })).status, 409);
  assert.equal(f.db.get("SELECT look FROM line_looks WHERE line_id = 's1'").look, 'clip');
});

test('PUT: an unknown line is a 404; a line id that is not an id is refused with a 422', async () => {
  const f = setup();
  const missing = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s99`, { look: 'face', rev: 0 });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error.message, /Line/);
  for (const bad of ['S1', 'a'.repeat(13), 'a_b', 'a.b', 'a%20b']) {
    const reply = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/${bad}`, { look: 'face', rev: 0 });
    assert.equal(reply.status, 422, bad);
  }
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0);
});

test('PUT: the body is strict: { look, rev } only (a bogus look, extra keys such as source or by, wrong types: 422)', async () => {
  const f = setup();
  const bad = [
    { look: 'bogus', rev: 0 }, { look: 'face' }, { rev: 0 }, { look: 'face', rev: -1 }, { look: 'face', rev: 1.5 }, { look: 'face', rev: '0' },
    { look: 'face', rev: 0, source: 'ai' }, { look: 'face', rev: 0, by: 'owner' }, { look: 'face', rev: 0, reason: 'x' }, { look: 'face', rev: 0, textHash: 'a'.repeat(16) },
    { look: ['face'], rev: 0 }, { look: null, rev: 0 }, {}, [], '"x"',
  ];
  for (const body of bad) {
    const reply = await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, body);
    assert.equal(reply.status, 422, JSON.stringify(body));
    assert.equal(reply.body.error.code, 'validation_failed');
  }
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0);
});

test('PUT: the saved row holds the hash and words of the line now (the client sends neither)', async () => {
  const f = setup();
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'text', rev: 0 });
  const row = f.db.get("SELECT * FROM line_looks WHERE line_id = 's1'");
  const { lineHash, wordsOf } = await import('../src/looks/text-hash.js');
  const narration = currentVersion(f.db, f.item.id).package.scenes[0].narration;
  assert.deepEqual([row.source, row.reason, row.text_hash, row.words, row.version_id], ['owner', '', lineHash(narration), wordsOf(narration), currentVersion(f.db, f.item.id).id]);
});

// ---- the key rule ----

test('a PUT and a plan write no version, no job and leave an approval as it was', async () => {
  const f = setup();
  approve(f);
  const before = counts(f.db, f.item.id);
  assert.equal((await call(f.router, 'POST', `/api/content/${f.item.id}/looks/plan`, {})).status, 200);
  assert.equal((await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: '3d', rev: 1 })).status, 200);
  assert.equal((await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s2`, { look: 'riso', rev: 1 })).status, 200);
  assert.deepEqual(counts(f.db, f.item.id), before);
  assert.equal(before.revoked[0].revoked_at, null);
  assert.equal(getItem(f.db, f.item.id).approved_version_id, before.approved);
});

test('a refused write (stale rev, bad body, unknown line) changes nothing either', async () => {
  const f = setup();
  approve(f);
  const before = counts(f.db, f.item.id);
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'face', rev: 9 });
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'zzz', rev: 0 });
  await call(f.router, 'PUT', `/api/content/${f.item.id}/looks/s99`, { look: 'face', rev: 0 });
  assert.deepEqual(counts(f.db, f.item.id), before);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0);
});

// ---- the laptop only, behind the guard ----

test('PUT and plan are refused from the phone (403) even when the guard is not in front, and write nothing', async () => {
  const f = setup();
  for (const [m, p, body] of [['PUT', `/api/content/${f.item.id}/looks/s1`, { look: 'face', rev: 0 }], ['POST', `/api/content/${f.item.id}/looks/plan`, {}]]) {
    const reply = await call(f.router, m, p, body, { phone: true });
    assert.equal(reply.status, 403, `${m} ${p}`);
    assert.equal(reply.body.error.code, 'laptop_only');
  }
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM line_looks').n, 0);
});

test('through the real guard: a write needs the CSRF token; the phone is refused for writes, not for the GET', () => {
  const guard = createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
  const laptop = (method, headers) => ({ method, headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, ...headers } });
  const phone = (method) => ({ method, headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net', 'x-csrf-token': 'csrf' } });
  for (const [method, url] of [['PUT', '/api/content/cnt_1/looks/s1'], ['POST', '/api/content/cnt_1/looks/plan']]) {
    assert.throws(() => guard(laptop(method, {}), url), (e) => e.status === 403 && e.code === 'csrf');
    assert.throws(() => guard(laptop(method, { 'x-csrf-token': 'wrong' }), url), (e) => e.status === 403 && e.code === 'csrf');
    assert.deepEqual(guard(laptop(method, { 'x-csrf-token': 'csrf' }), url), { viaPhone: false });
    assert.throws(() => guard(phone(method), url), (e) => e.status === 403 && e.code === 'laptop_only');
    assert.equal(phoneBlocked(method, url), true);
  }
  assert.equal(phoneBlocked('GET', '/api/content/cnt_1/looks'), false);
  assert.equal(guard({ method: 'GET', headers: { host: 'laptop.tail.ts.net' } }, '/api/content/cnt_1/looks').viaPhone, true);
});

test('the server registers the routes', async () => {
  const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ registerLooks \} from '\.\/web\/api-looks\.js';/);
  assert.match(source, /registerLooks\(router, ctx\)/);
});
