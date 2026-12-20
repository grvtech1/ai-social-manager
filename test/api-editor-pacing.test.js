// P10 E2 (pacing hints): the two routes of src/web/api-editor-pacing.js and the phone rule that makes the dismiss laptop-only.
//   GET  /api/content/:id/editor/pacing          -> { hints, hidden, canWrite }   (settings.aiEdit.pacingHints off = 404, message and hint)
//   POST /api/content/:id/editor/pacing/dismiss  { key, reason } -> { dismissed: true, key, reason, written }
// An unbuilt route already answers 404 "Unknown endpoint" (src/server.js:376), so every 404-off case asserts the message and the
// hint, never the status alone.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-editor-pacing.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { seedItem } from './p1b-fixtures.js';
import { addVersion } from '../src/content/store.js';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import * as phoneModule from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { syncLedger } from '../src/learning/ledger.js';

const { registerEditorPacing } = await import('../src/web/api-editor-pacing.js').catch(() => ({ registerEditorPacing: null }));

const OFF_MESSAGE = 'Pacing hints are switched off.';
const OFF_HINT = 'Turn them on in Settings, AI.';
const PATH = (id, tail = '') => `/api/content/${id}/editor/pacing${tail}`;
const withFlag = (settings, pacingHints) => ({ ...settings, aiEdit: { ...settings.aiEdit, pacingHints } });

async function call(router, method, url, body, { phone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  if (!route) { // what src/server.js answers for a path nothing serves
    return { status: 404, body: { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } } };
  }
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = phone;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

const addRender = (db, item, version, scenes, id, status, at) => db.run('INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, item.id, version.id, status, JSON.stringify({ scenes, cutTimes: [] }), at);

/** A video of five scenes (hook, s1, s2, s3, cta) with a finished render whose scene times we choose. */
function setup({ on = true, render = true, times = [[0, 3], [3, 12], [12, 15], [15, 26], [26, 28]], db = freshDb('pacing-api') } = {}) {
  const settings = settingsFor(db);
  const { item, version } = seedItem(db, settings);
  const scenes = version.package.scenes.map((s, i) => ({ sceneId: s.id, start: times[i][0], end: times[i][1] }));
  if (render) addRender(db, item, version, scenes, 'rnd_1', 'succeeded', new Date().toISOString());
  let current = withFlag(settings, on);
  const router = createRouter();
  if (registerEditorPacing) registerEditorPacing(router, { db, getSettings: () => current });
  return { db, item, version, router, setFlag: (v) => { current = withFlag(settings, v); }, call: (...a) => call(router, ...a), get: (opts) => call(router, 'GET', PATH(item.id), undefined, opts), dismiss: (body, opts) => call(router, 'POST', PATH(item.id, '/dismiss'), body, opts) };
}
const rows = (db, id) => db.all("SELECT * FROM audit_log WHERE action = 'editor.pacing.dismiss' AND target = ?", id);

// ---- off: 404 with the message and the hint (never the status alone) ----

for (const [name, run] of [
  ['laptop GET', (f) => f.get()],
  ['phone GET', (f) => f.get({ phone: true })],
  ['laptop POST dismiss', (f) => f.dismiss({ key: 'k', reason: 'not_now' })],
]) {
  test(`setting off: ${name} is 404 with "${OFF_MESSAGE}" and the hint, and writes nothing`, async () => {
    const f = setup({ on: false });
    const reply = await run(f);
    assert.equal(reply.status, 404);
    assert.equal(reply.body.error.message, OFF_MESSAGE);
    assert.equal(reply.body.error.hint, OFF_HINT);
    assert.equal(rows(f.db, f.item.id).length, 0);
  });
}

test('setting off: the POST answers before its body is read (a body that is not JSON still gets the off answer)', async () => {
  const f = setup({ on: false });
  const reply = await f.dismiss('not json at all');
  assert.equal(reply.body.error.message, OFF_MESSAGE);
});

test('a settings object without the key (an old file) is off', async () => {
  const f = setup({ on: true });
  f.setFlag(undefined);
  assert.equal((await f.get()).body.error.message, OFF_MESSAGE);
});

// ---- on: the list ----

test('GET: the hints (longest first), the number hidden, and canWrite (true at the laptop, false from a phone)', async () => {
  const f = setup();
  const laptop = await f.get();
  assert.equal(laptop.status, 200);
  assert.deepEqual(Object.keys(laptop.body.data).sort(), ['canWrite', 'hidden', 'hints']);
  assert.equal(laptop.body.data.canWrite, true);
  assert.equal(laptop.body.data.hidden, 0);
  assert.deepEqual(laptop.body.data.hints.map((h) => [h.sceneId, h.line, h.from, h.to]), [['s3', 4, 15, 26], ['s1', 2, 3, 12]]);
  const phone = await f.get({ phone: true });
  assert.equal(phone.status, 200);
  assert.equal(phone.body.data.canWrite, false);
  assert.deepEqual(phone.body.data.hints, laptop.body.data.hints, 'a phone reads the same hints');
});

test('GET: a video with no still stretch answers an empty list', async () => {
  const f = setup({ times: [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15]] });
  assert.deepEqual((await f.get()).body.data, { hints: [], hidden: 0, canWrite: true });
});

test('GET: an unknown video is a 404', async () => {
  const f = setup();
  const reply = await call(f.router, 'GET', PATH('cnt_unknown'));
  assert.equal(reply.status, 404);
  assert.equal(reply.body.error.code, 'not_found');
  assert.match(reply.body.error.message, /not found/i, 'the video is unknown, not the endpoint');
  assert.notEqual(reply.body.error.message, OFF_MESSAGE);
});

test('GET: each hint also names its scene\'s start and end on the render (sceneFrom, sceneTo), for the client\'s scene-relative seek; the dismissal row does not store them', async () => {
  const f = setup();
  const { hints } = (await f.get()).body.data;
  assert.deepEqual(hints.map((h) => [h.sceneId, h.sceneFrom, h.sceneTo]), [['s3', 15, 26], ['s1', 3, 12]]);
  await f.dismiss({ key: hints[0].key, reason: 'not_now' });
  assert.deepEqual(Object.keys(JSON.parse(rows(f.db, f.item.id)[0].details_json)).sort(), ['from', 'key', 'reason', 'sceneId', 'to']);
});

test('GET: 5 hints show 3 and say 2 are hidden; a dismissed hint is not counted as hidden', async () => {
  const f = setup({ times: [[0, 6], [6, 14], [14, 23], [23, 33], [33, 40]] });
  const first = (await f.get()).body.data;
  assert.equal(first.hints.length, 3);
  assert.equal(first.hidden, 2);
  const dismissed = await f.dismiss({ key: first.hints[0].key, reason: 'meant_still' });
  assert.equal(dismissed.status, 200);
  const second = (await f.get()).body.data;
  assert.equal(second.hints.length, 3, 'the next one fills the list');
  assert.equal(second.hidden, 1, 'dismissed hints are not hidden ones');
  assert.ok(!second.hints.some((h) => h.key === first.hints[0].key));
});

test('GET: no successful render of the current version answers { hints: [], needsRender: true }, never a guess from the words', async () => {
  const none = setup({ render: false });
  assert.deepEqual((await none.get()).body.data, { hints: [], hidden: 0, canWrite: true, needsRender: true });
  assert.deepEqual((await none.get({ phone: true })).body.data, { hints: [], hidden: 0, canWrite: false, needsRender: true });
  const failed = setup({ render: false });
  const scenes = failed.version.package.scenes.map((s, i) => ({ sceneId: s.id, start: i * 10, end: i * 10 + 9 }));
  addRender(failed.db, failed.item, failed.version, scenes, 'rnd_f', 'failed', new Date().toISOString());
  assert.equal((await failed.get()).body.data.needsRender, true, 'a failed render does not count');
  const partial = setup({ render: false });
  addRender(partial.db, partial.item, partial.version, scenes.slice(0, 2), 'rnd_p', 'succeeded', new Date().toISOString());
  assert.equal((await partial.get()).body.data.needsRender, true, 'a render with no time for some scene does not count');
  const old = setup();
  addVersion(old.db, old.item.id, { ...old.version.package, scenes: old.version.package.scenes.map((x, i) => (i === 1 ? { ...x, narration: x.narration + ' again' } : x)) }, { createdBy: 'test' });
  assert.equal((await old.get()).body.data.needsRender, true, 'a render of another version does not count');
  assert.equal(rows(none.db, none.item.id).length, 0, 'nothing is written');
});

test('GET: with a render the answer has no needsRender field; with the switch off a missing render is still the off 404', async () => {
  const f = setup();
  assert.equal(Object.hasOwn((await f.get()).body.data, 'needsRender'), false);
  const off = setup({ on: false, render: false });
  assert.equal((await off.get()).body.error.message, OFF_MESSAGE);
});

test('POST dismiss: with no render of this version no hint exists, so the dismiss is a 404 and writes nothing', async () => {
  const f = setup({ render: false });
  assert.equal((await f.dismiss({ key: 'anything', reason: 'not_now' })).status, 404);
  assert.equal(rows(f.db, f.item.id).length, 0);
});

test('a hint dismissed with "always hide" stays hidden after a re-render of the same edit with every time shifted 0.6 s', async () => {
  const f = setup();
  const first = (await f.get()).body.data.hints;
  assert.equal(first.length, 2);
  await f.dismiss({ key: first[0].key, reason: 'meant_still' });
  const shifted = f.version.package.scenes.map((s, i) => ({ sceneId: s.id, start: [0, 3, 12, 15, 26][i] + 0.6, end: [3, 12, 15, 26, 28][i] + 0.6 }));
  addRender(f.db, f.item, f.version, shifted, 'rnd_2', 'succeeded', new Date(Date.now() + 60000).toISOString());
  const after = (await f.get()).body.data.hints;
  assert.deepEqual(after.map((h) => h.sceneId), [first[1].sceneId], 'the dismissed one is still hidden, the other one still shows');
  assert.notEqual(after[0].from, first[1].from, 'control: the new render really has other times');
});

// ---- on: the dismissal ----

test('POST dismiss: the hint leaves the list, survives a new router (a reload) and another read, and is one audit row', async () => {
  const f = setup();
  const key = (await f.get()).body.data.hints[0].key;
  const reply = await f.dismiss({ key, reason: 'need_time' });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body.data, { dismissed: true, key, reason: 'need_time', written: true });
  const again = await f.dismiss({ key, reason: 'need_time' });
  assert.equal(again.body.data.written, false, 'a double click adds no row');
  assert.equal(rows(f.db, f.item.id).length, 1);
  assert.ok(!(await f.get()).body.data.hints.some((h) => h.key === key));
  const fresh = createRouter();
  registerEditorPacing(fresh, { db: f.db, getSettings: () => withFlag(settingsFor(f.db), true) });
  assert.ok(!(await call(fresh, 'GET', PATH(f.item.id))).body.data.hints.some((h) => h.key === key));
});

test('POST dismiss: a key that is not a hint of this video is a 404 and a body with extras or a bad reason is a 422; nothing is written', async () => {
  const f = setup();
  const key = (await f.get()).body.data.hints[0].key;
  assert.equal((await f.dismiss({ key: 'no-such-key', reason: 'not_now' })).status, 404);
  assert.equal((await f.dismiss({ key, reason: 'because' })).status, 422);
  assert.equal((await f.dismiss({ key, reason: 'not_now', at: '2001-01-01' })).status, 422);
  assert.equal((await f.dismiss({ reason: 'not_now' })).status, 422);
  assert.equal(rows(f.db, f.item.id).length, 0);
});

test('POST dismiss: when the write fails the error comes back and the hint is still listed', async () => {
  const f = setup();
  const key = (await f.get()).body.data.hints[0].key;
  const real = f.db.audit;
  f.db.audit = () => { throw new Error('disk full'); };
  try {
    const reply = await f.dismiss({ key, reason: 'not_now' });
    assert.ok(reply.status >= 400, `status ${reply.status}`);
    assert.equal(reply.body.ok, false);
  } finally {
    f.db.audit = real;
  }
  assert.equal(rows(f.db, f.item.id).length, 0);
  assert.ok((await f.get()).body.data.hints.some((h) => h.key === key));
});

test('guard (green before and after): a dismissal creates no version, leaves the package (the owner storyboard picks) as it was and changes no approval; it is not in the learning ledger', async () => {
  const f = setup();
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', f.version.id, f.item.id);
  const snap = () => JSON.stringify([f.db.all('SELECT id, package_json FROM content_versions WHERE content_id = ?', f.item.id), f.db.all('SELECT id FROM approvals WHERE content_id = ?', f.item.id), f.db.get('SELECT approved_version_id FROM content_items WHERE id = ?', f.item.id)]);
  const before = snap();
  const key = (await f.get()).body.data?.hints?.[0]?.key ?? 'none';
  await f.dismiss({ key, reason: 'meant_still' });
  assert.equal(snap(), before);
  syncLedger(f.db);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_decisions').n, 0);
  assert.equal(f.db.all("SELECT 1 FROM feedback WHERE detail_json LIKE '%pacing%'").length, 0);
});

// ---- the phone: the dismiss is laptop-only, whatever the setting ----

const DISMISS = '/api/content/cnt_1/editor/pacing/dismiss';
const guard = () => createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
const phoneReq = (method) => ({ method, headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net', 'x-csrf-token': 'csrf' } });

test('the phone cannot dismiss (403 laptop_only), with the setting on or off, and a phone GET passes the guard', async () => {
  for (const on of [true, false]) {
    const f = setup({ on });
    assert.throws(() => guard()(phoneReq('POST'), DISMISS), (e) => e.status === 403 && e.code === 'laptop_only', `setting ${on}`);
    assert.equal(rows(f.db, f.item.id).length, 0, 'nothing is written when blocked');
  }
  assert.equal(phoneModule.phoneBlocked('POST', DISMISS), true);
  assert.equal(phoneModule.phoneBlocked('GET', '/api/content/cnt_1/editor/pacing'), false);
  assert.equal(guard()({ method: 'GET', headers: { host: 'laptop.tail.ts.net' } }, '/api/content/cnt_1/editor/pacing').viaPhone, true);
  const laptop = { method: 'POST', headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, 'x-csrf-token': 'csrf' } };
  assert.deepEqual(guard()(laptop, DISMISS), { viaPhone: false });
});

// The sentence and the hint come from PS0 (a lead-owned commit: PHONE_BLOCKED entries with their own sentence). Until PS0 is in the
// tree the guard answers the generic laptop_only sentence, so this case is skipped (with its reason) and runs once PS0 lands.
test('the phone refusal says "Dismiss hints at the laptop." with the hint "Open the app on the laptop." (never "Try again")', { skip: typeof phoneModule.phoneBlockEntry === 'function' ? false : 'PS0 (phoneBlockEntry) is not in this tree' }, () => {
  assert.throws(() => guard()(phoneReq('POST'), DISMISS), (e) => {
    assert.equal(e.code, 'laptop_only');
    assert.equal(e.message, 'Dismiss hints at the laptop.');
    assert.equal(e.hint, 'Open the app on the laptop.');
    assert.doesNotMatch(`${e.message} ${e.hint}`, /try again/i);
    return true;
  });
});

test('the entry of the dismiss route carries its own sentence (PS0 reads it as the third element)', () => {
  const source = fs.readFileSync(new URL('../src/web/phone.js', import.meta.url), 'utf8');
  assert.match(source, /editor\\\/pacing\\\/dismiss\$\/, 'write', 'Dismiss hints at the laptop\.'\]/);
});

test('the server registers the routes', () => {
  const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ registerEditorPacing \} from '\.\/web\/api-editor-pacing\.js';/);
  assert.match(source, /registerEditorPacing\(router, ctx\)/);
});
