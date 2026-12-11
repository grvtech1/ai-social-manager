// P1B B3: GET /api/content/:id/ai-picks and POST /api/ai-picks/:id/undo (src/web/api-ai-picks.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerAiPicks } from '../src/web/api-ai-picks.js';
import { phoneBlocked } from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { createContentItem, addVersion, currentVersion, getItem } from '../src/content/store.js';
import { packageFromAnswerWithSwap } from '../src/scripting/generate.js';
import { recordHookPick } from '../src/ai-picks/record-hook.js';
import { aiAnswer } from './p1b-ai-answer.js';
import { quiet } from './p1b-fixtures.js';

const draft = { item: { title: 'ChatGPT prompt', pillar: 'tutorial' }, topic: null, series: null, sources: [], joined: null, timeSensitive: false, language: 'hinglish', pack: null };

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

/** A script the AI wrote with a hook swap (so there is a hook pick), its scenes renamed s1, s2, ... */
function setup() {
  const db = freshDb('picks-api');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt', series: 'ai-in-30', pillar: 'tutorial' });
  const { pkg, swap } = packageFromAnswerWithSwap(draft, settings, { data: aiAnswer(), provider: 'test', model: 'test' });
  const named = { ...pkg, scenes: pkg.scenes.map((s, i) => ({ ...s, id: `s${i + 1}` })) };
  const version = addVersion(db, item.id, named, { createdBy: 'ai:test/test', note: 'Script drafted' });
  const hookPick = recordHookPick(db, { contentId: item.id, versionId: version.id, pkg: named, swap });
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, log: quiet };
  registerLooks(router, ctx);
  registerAiPicks(router, ctx);
  const url = (p) => `/api/content/${item.id}${p}`;
  // The screen always names the video it is on: an undo URL without a query gets ?content=<this video> here. `raw` sends it as given.
  const named_ = (u) => (/^\/api\/ai-picks\/[^/?]+\/undo$/.test(u) ? `${u}?content=${item.id}` : u);
  return { db, settings, item, version, hookPick, router, url, lines: named.scenes.length, call: (m, u, ...rest) => call(router, m, named_(u), ...rest), raw: (...a) => call(router, ...a) };
}
const plan = async (f) => (await f.call('POST', f.url('/looks/plan'), {})).body.data;
const approve = (f) => {
  const v = currentVersion(f.db, f.item.id);
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', v.id, f.item.id);
  f.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', ?)", f.item.id, v.id, new Date().toISOString());
};
const PICK_FIELDS = ['actor', 'after', 'before', 'createdAt', 'id', 'kind', 'reason', 'revokesApproval', 'undoable', 'undone', 'why'];

// ---- list ----

test('GET ai-picks: the envelope, newest first, only the public fields of each pick', async () => {
  const f = setup();
  const planned = await plan(f);
  const reply = await f.call('GET', f.url('/ai-picks'));
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body).sort(), ['data', 'error', 'ok']);
  assert.deepEqual(Object.keys(reply.body.data), ['picks', 'canWrite']);
  assert.equal(reply.body.data.canWrite, true, 'at the laptop');
  const { picks } = reply.body.data;
  assert.deepEqual(picks.map((p) => p.kind), ['look', 'hook']);
  assert.equal(picks[0].id, planned.pickId);
  for (const p of picks) assert.deepEqual(Object.keys(p).sort(), PICK_FIELDS);
  assert.equal(picks[0].undoable, true);
  assert.equal(picks[0].undone, false);
  assert.deepEqual(picks[0].after.lines, Array.from({ length: f.lines }, (_, i) => `s${i + 1}`));
  assert.equal(picks[1].id, f.hookPick.id);
  const text = JSON.stringify(picks);
  assert.doesNotMatch(text, /text_hash|words|C:\\|\/files\//, 'no row internals, no paths');
});

test('GET ai-picks: ?kind= narrows to one kind and ?open=true to the picks not undone; anything else is a 422', async () => {
  const f = setup();
  const planned = await plan(f);
  assert.deepEqual((await f.call('GET', f.url('/ai-picks?kind=hook'))).body.data.picks.map((p) => p.id), [f.hookPick.id]);
  assert.deepEqual((await f.call('GET', f.url('/ai-picks?kind=cover'))).body.data.picks, []);
  await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  assert.deepEqual((await f.call('GET', f.url('/ai-picks?open=true'))).body.data.picks.map((p) => p.id), [f.hookPick.id]);
  assert.equal((await f.call('GET', f.url('/ai-picks?open=false'))).body.data.picks.length, 2);
  const undone = (await f.call('GET', f.url('/ai-picks?kind=look'))).body.data.picks[0];
  assert.deepEqual([undone.undone, undone.undoable, undone.why], [true, false, 'Already undone.']);
  for (const q of ['kind=bogus', 'kind=', 'kind=look&kind=hook', 'open=yes', 'open=1', 'open=', 'open=true&open=false', 'who=me', 'kind=look&limit=500']) {
    const reply = await f.call('GET', f.url(`/ai-picks?${q}`));
    assert.equal(reply.status, 422, q);
    assert.equal(reply.body.ok, false);
  }
});

test('GET ai-picks: an unknown video is a 404; the phone may read the list', async () => {
  const f = setup();
  assert.equal((await f.call('GET', '/api/content/cnt_nope/ai-picks')).status, 404);
  const phone = await f.call('GET', f.url('/ai-picks'), undefined, { phone: true });
  assert.equal(phone.status, 200);
  assert.equal(phone.body.data.picks.length, 1);
  assert.equal(phone.body.data.canWrite, false, 'from the phone');
});

test('GET ai-picks: picks of another video are not in the list', async () => {
  const f = setup();
  await plan(f);
  const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
  assert.deepEqual((await f.call('GET', `/api/content/${other.id}/ai-picks`)).body.data.picks, []);
});

// ---- undo ----

test('undo of a look pick: the planned looks go away, the answer says how many; the lines show no look again', async () => {
  const f = setup();
  const planned = await plan(f);
  const reply = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body), ['ok', 'data', 'error']);
  assert.deepEqual(reply.body.data, { pickId: planned.pickId, kind: 'look', restored: f.lines, kept: [], message: `Put back ${f.lines} lines.` });
  const view = (await f.call('GET', f.url('/looks'))).body.data;
  assert.equal(view.unplanned, f.lines);
  assert.ok(view.lines.every((l) => l.look === null && l.pickId === null));
  // "Plan looks again" works after an Undo: it plans anew, with a new pick
  const again = await plan(f);
  assert.equal(again.planned, f.lines);
  assert.notEqual(again.pickId, planned.pickId);
});

test('undo keeps the line he changed since and says which', async () => {
  const f = setup();
  const planned = await plan(f);
  await f.call('PUT', f.url('/looks/s2'), { look: 'riso', rev: 1 });
  const reply = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  assert.equal(reply.body.data.restored, f.lines - 1);
  assert.deepEqual(reply.body.data.kept, ['s2']);
  assert.match(reply.body.data.message, /Kept 1 line you changed/);
  const s2 = (await f.call('GET', f.url('/looks'))).body.data.lines[1];
  assert.deepEqual([s2.look, s2.source], ['riso', 'owner']);
});

test('a second undo is a 409 and changes nothing', async () => {
  const f = setup();
  const planned = await plan(f);
  await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  await f.call('PUT', f.url('/looks/s1'), { look: 'clip', rev: 0 });
  const second = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  assert.equal(second.status, 409);
  assert.equal(second.body.ok, false);
  assert.equal(second.body.error.code, 'conflict');
  assert.equal((await f.call('GET', f.url('/looks'))).body.data.lines[0].look, 'clip');
});

test('undo of the hook pick on an approved video: a new version, the approval revoked, the answer says so', async () => {
  const f = setup();
  approve(f);
  const view = (await f.call('GET', f.url('/ai-picks'))).body.data.picks.find((p) => p.kind === 'hook');
  assert.deepEqual([view.undoable, view.revokesApproval], [true, true], 'the list says it before he presses');
  assert.equal((await f.call('GET', f.url('/looks'))).body.data.hookPick.undoId, f.hookPick.id);
  const versions = () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n;
  const before = versions();
  const reply = await f.call('POST', `/api/ai-picks/${f.hookPick.id}/undo`, {});
  assert.equal(reply.status, 200);
  assert.equal(reply.body.data.kind, 'hook');
  assert.equal(reply.body.data.approvalRevoked, true);
  assert.equal(reply.body.data.unchanged, false);
  assert.equal(versions(), before + 1);
  assert.equal(getItem(f.db, f.item.id).approved_version_id, null);
  assert.ok(f.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_1'").revoked_at);
  assert.equal(currentVersion(f.db, f.item.id).package.recommendedHook, f.hookPick.before.index);
});

test('undo of the hook pick on a video that is not approved: a new version, nothing to revoke', async () => {
  const f = setup();
  const reply = await f.call('POST', `/api/ai-picks/${f.hookPick.id}/undo`, {});
  assert.equal(reply.status, 200);
  assert.deepEqual([reply.body.data.approvalRevoked, reply.body.data.unchanged], [false, false]);
  assert.equal((await f.call('GET', f.url('/looks'))).body.data.hookPick?.undoId ?? null, null, 'the undone pick is no longer offered');
});

test('an unknown pick is a 404; an id that cannot be a pick id is a 422', async () => {
  const f = setup();
  const unknown = await f.call('POST', '/api/ai-picks/pck_abcdefghij12/undo', {});
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, 'not_found');
  for (const bad of ['pick_abcdefghij12', 'pck_short', 'pck_ABCDEFGHIJ12', 'pck_abcdefghij12345678901', 'pck_abcdefghij1%2f']) {
    const reply = await f.call('POST', `/api/ai-picks/${bad}/undo`, {});
    assert.ok([404, 422].includes(reply.status), bad);
    assert.equal(reply.body.ok, false);
  }
  assert.equal((await f.call('POST', '/api/ai-picks/pck_short/undo', {})).status, 422);
});

test('a pick of another video is a 404 when the request names the video it is on (?content=)', async () => {
  const f = setup();
  const planned = await plan(f);
  const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
  const wrong = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo?content=${other.id}`, {});
  assert.equal(wrong.status, 404);
  assert.equal(f.db.get('SELECT undone_at FROM ai_picks WHERE id = ?', planned.pickId).undone_at, null);
  const right = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo?content=${f.item.id}`, {});
  assert.equal(right.status, 200);
});

test('the video the undo is for is required: none, an empty one or two of them is a 422 and the pick stays open', async () => {
  const f = setup();
  const planned = await plan(f);
  for (const q of ['', '?content=', `?content=${f.item.id}&content=${f.item.id}`]) {
    const reply = await f.raw('POST', `/api/ai-picks/${planned.pickId}/undo${q}`, {});
    assert.equal(reply.status, 422, q);
    assert.equal(reply.body.ok, false);
  }
  assert.equal(f.db.get('SELECT undone_at FROM ai_picks WHERE id = ?', planned.pickId).undone_at, null);
});

test('a pick whose video is gone is a 404, not an error', async () => {
  const f = setup();
  const planned = await plan(f);
  f.db.run('PRAGMA foreign_keys = OFF');
  f.db.run('DELETE FROM content_items WHERE id = ?', f.item.id);
  f.db.run('PRAGMA foreign_keys = ON');
  assert.equal((await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {})).status, 404);
});

test('the undo body is strict: {} only (no by, no force); other query keys are refused', async () => {
  const f = setup();
  const planned = await plan(f);
  for (const body of [{ by: 'phone' }, { force: true }, { pickId: planned.pickId }, [], '"x"']) {
    const reply = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, body);
    assert.equal(reply.status, 422, JSON.stringify(body));
  }
  assert.equal((await f.call('POST', `/api/ai-picks/${planned.pickId}/undo?content=${f.item.id}&by=phone`, {})).status, 422);
  assert.equal(f.db.get('SELECT undone_at FROM ai_picks WHERE id = ?', planned.pickId).undone_at, null);
  const ok = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`);
  assert.equal(ok.status, 200, 'no body at all is fine');
});

test('the actor of an undo is the session\'s, never the request\'s: it is saved as owner', async () => {
  const f = setup();
  const planned = await plan(f);
  await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  assert.equal(f.db.get('SELECT undone_by FROM ai_picks WHERE id = ?', planned.pickId).undone_by, 'owner');
});

test('undo is refused from the phone (403, laptop only) and leaves the pick open', async () => {
  const f = setup();
  const planned = await plan(f);
  const reply = await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {}, { phone: true });
  assert.equal(reply.status, 403);
  assert.equal(reply.body.error.code, 'laptop_only');
  assert.equal(f.db.get('SELECT undone_at FROM ai_picks WHERE id = ?', planned.pickId).undone_at, null);
});

test('error answers carry a plain message and no stack, path or table name', async () => {
  const f = setup();
  const planned = await plan(f);
  await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {});
  const replies = [
    await f.call('POST', `/api/ai-picks/${planned.pickId}/undo`, {}),
    await f.call('POST', '/api/ai-picks/pck_abcdefghij12/undo', {}),
    await f.call('POST', '/api/ai-picks/pck_short/undo', {}),
    await f.call('GET', f.url('/ai-picks?kind=bogus')),
  ];
  for (const r of replies) assert.doesNotMatch(JSON.stringify(r.body), /\bat \w|\.js|C:\\|ai_picks|line_looks|SQLITE/);
});

// ---- the laptop only, behind the guard ----

test('through the real guard: the undo needs the CSRF token and is refused from the phone; the list is open', () => {
  const guard = createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
  const laptop = (headers) => ({ method: 'POST', headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, ...headers } });
  const phone = { method: 'POST', headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net', 'x-csrf-token': 'csrf' } };
  const url = '/api/ai-picks/pck_abcdefghij12/undo';
  assert.throws(() => guard(laptop({}), url), (e) => e.status === 403 && e.code === 'csrf');
  assert.throws(() => guard(laptop({ 'x-csrf-token': 'wrong' }), url), (e) => e.status === 403 && e.code === 'csrf');
  assert.deepEqual(guard(laptop({ 'x-csrf-token': 'csrf' }), url), { viaPhone: false });
  assert.throws(() => guard(phone, url), (e) => e.status === 403 && e.code === 'laptop_only');
  assert.equal(phoneBlocked('POST', url), true);
  assert.equal(phoneBlocked('GET', '/api/content/cnt_1/ai-picks'), false);
  assert.equal(guard({ method: 'GET', headers: { host: 'laptop.tail.ts.net' } }, '/api/content/cnt_1/ai-picks').viaPhone, true);
});

test('the server registers the routes', () => {
  const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ registerAiPicks \} from '\.\/web\/api-ai-picks\.js';/);
  assert.match(source, /registerAiPicks\(router, ctx\)/);
});
