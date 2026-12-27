// P1D D2: GET /api/content/:id/make, GET /api/content/:id/looks/estimates, POST /api/content/:id/looks/mix (src/web/api-looks-make.js).
// The key rules: Mix and One look write line_looks rows and ONE ai_picks row, never a version, a job or an approval; Mix never
// writes Paper drawing; Undo (P1B) puts every line back exactly.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createContentItem, currentVersion } from '../src/content/store.js';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerAiPicks } from '../src/web/api-ai-picks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { phoneBlocked } from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { allSamples } from '../src/looks/history.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { registerPreflight, PREFLIGHT_CACHE_MS } from '../src/web/api-preflight.js';
import { quiet } from './p1b-fixtures.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript, approvalState } from './looks-make-helpers.js';
import { callRoute, finishMaster, finishPreview, plantSaved, queueShotJob, real, routesOf, setLook, setStatus, world3d } from './looks-master-helpers.js';

const STALE = 'The looks changed in another window. Reload.';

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

function setup({ presenter, mutate, settingsPatch = {}, checks = OK_CHECKS, deps = SIGNAL_DEPS } = {}) {
  const f = setupScript({ ...(presenter === undefined ? {} : { presenter }), ...(mutate ? { mutate } : {}) });
  const settings = { ...f.settings, ...settingsPatch };
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerAiPicks(router, ctx);
  registerLooksMake(router, ctx, { checks: typeof checks === 'function' ? checks : () => checks, deps });
  const id = f.item.id;
  const url = (p = '') => `/api/content/${id}${p}`;
  // The page sends the version it showed with every Mix; here the "page" has just loaded the current one.
  const withVersion = (body) => (body && typeof body === 'object' && !Array.isArray(body) && 'mode' in body && !('versionId' in body) ? { ...body, versionId: currentVersion(f.db, id)?.id } : body);
  return {
    ...f,
    router,
    id,
    url,
    get: (p = '/make', o) => call(router, 'GET', url(p), undefined, o),
    mix: (body, o) => call(router, 'POST', url('/looks/mix'), withVersion(body), o),
    mixRaw: (body, o) => call(router, 'POST', url('/looks/mix'), body, o), // exactly the body given: for the bodies that must be refused
    plan: () => call(router, 'POST', url('/looks/plan'), {}),
    undo: (pickId) => call(router, 'POST', `/api/ai-picks/${pickId}/undo?content=${id}`, {}),
    rows: () => listRows(f.db, id),
    picks: () => f.db.all('SELECT * FROM ai_picks WHERE content_id = ? ORDER BY created_at, rowid', id),
    revsNow: async () => Object.fromEntries((await call(router, 'GET', url('/make'))).body.data.lines.map((l) => [l.lineId, l.rev])),
  };
}

const looksOf = (reply) => reply.body.data.lines.map((l) => l.look);
const noNeighboursEqual = (looks) => looks.every((look, i) => i === 0 || look !== looks[i - 1]);

// ---- GET /make ----

test('GET /make: the { ok, data, error } envelope and the keys the Make screen reads', async () => {
  const f = setup();
  const reply = await f.get();
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body).sort(), ['data', 'error', 'ok']);
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  const d = reply.body.data;
  assert.deepEqual(Object.keys(d).sort(), ['availability', 'canWrite', 'capabilities', 'editable', 'estimates', 'item', 'lines', 'looks', 'madeAs', 'pickId', 'presenter', 'queue', 'seconds', 'shotPromotion', 'shots', 'state', 'unplanned', 'versionId', 'voice']);
  assert.equal(d.lines.length, f.lineIds.length);
  assert.deepEqual(d.looks.map((l) => l.key), LOOK_KEYS);
  assert.deepEqual(d.item.id, f.id);
});

test('GET /make and /looks/estimates: the phone reads (canWrite false), the laptop writes', async () => {
  const f = setup();
  assert.equal((await f.get()).body.data.canWrite, true);
  const phone = await f.get('/make', { phone: true });
  assert.deepEqual([phone.status, phone.body.data.canWrite, phone.body.data.lines.length], [200, false, f.lineIds.length]);
  const est = await f.get('/looks/estimates', { phone: true });
  assert.equal(est.status, 200);
  assert.deepEqual(Object.keys(est.body.data).sort(), ['lines', 'totals']);
  assert.equal(est.body.data.lines.length, f.lineIds.length);
});

test('GET /looks/estimates: every line has an estimate for every look; no history says so', async () => {
  const f = setup();
  const d = (await f.get('/looks/estimates')).body.data;
  assert.deepEqual(Object.keys(d.lines[0].byLook).sort(), [...LOOK_KEYS].sort());
  assert.equal(d.lines[0].byLook['3d'].label, 'no history yet');
  assert.deepEqual(d.totals, { remainingMinutes: 0, unknownShots: 0 });
});

test('GET: an unknown video is a 404 envelope; an id of the wrong shape is a 422 and reads nothing', async () => {
  const f = setup();
  for (const p of ['/make', '/looks/estimates']) {
    const reply = await call(f.router, 'GET', `/api/content/cnt_nope${p}`);
    assert.deepEqual([reply.status, reply.body.ok, reply.body.data], [404, false, null], p);
    const odd = await call(f.router, 'GET', `/api/content/bad%20id${p}`);
    assert.equal(odd.status, 422, p);
  }
});

test('GET /make: a preflight that failed to load still answers, with the PC looks "not checked"', async () => {
  const boom = setup({ checks: () => { throw new Error('preflight died at C:\\secret\\place'); } });
  const d = (await boom.get()).body.data;
  assert.equal(d.availability.screen.available, null);
  assert.equal(d.availability.text.available, true);
});

test('GET /make: a video from his recording and a video with no script answer with their state', async () => {
  const f = recordingVideo();
  const router = createRouter();
  registerLooksMake(router, { db: f.db, getSettings: () => f.settings, secrets: null, log: quiet }, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  assert.equal((await call(router, 'GET', `/api/content/${f.id}/make`)).body.data.state, 'recording');
  const item = createContentItem(f.db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  assert.equal((await call(router, 'GET', `/api/content/${item.id}/make`)).body.data.state, 'no_script');
});

// ---- POST mix ----

test('Mix: 201 { lines, pickId, skipped, notes }; every line gets a look, no two neighbours match, never Paper drawing', async () => {
  const f = setup();
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['lines', 'notes', 'pickId', 'skipped']);
  const looks = looksOf(reply);
  assert.equal(looks.length, f.lineIds.length);
  assert.ok(looks.every((l) => ['face', 'text', 'screen'].includes(l)), `only looks that can be made: ${looks}`);
  assert.ok(noNeighboursEqual(looks), `no neighbours equal: ${looks}`);
  assert.ok(reply.body.data.lines.every((l) => l.source === 'ai' && l.rev === 1 && l.reason.length > 5));
  assert.match(reply.body.data.pickId, /^pck_/);
  assert.ok(reply.body.data.skipped.some((s) => s.look === 'clip') && reply.body.data.skipped.every((s) => /left out/.test(s.reason)));
});

test('Mix right after the screen opened (every line still rev 0): an unplanned script is planned and mixed as ONE pick', async () => {
  const f = setup();
  assert.equal(f.rows().length, 0);
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.equal(f.picks().length, 1, 'plan + mix is one pick');
  assert.equal(f.rows().length, f.lineIds.length);
  assert.equal(f.picks()[0].reason, 'Mixed the looks so neighbouring shots differ where they can.');
  assert.deepEqual([f.picks()[0].kind, f.picks()[0].actor, f.picks()[0].target], ['look', 'ai', 'looks']);
});

test('Mix: writes only line_looks and the one pick: no version, no job, no render; approval untouched', async () => {
  const f = setup();
  const before = approvalState(f.db, f.id);
  await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(approvalState(f.db, f.id), before);
});

test('Mix: the same input twice gives the same looks, and the second one writes nothing new', async () => {
  const f = setup();
  const first = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  const rows = JSON.stringify(f.rows());
  const second = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(second.status, 201);
  assert.deepEqual(looksOf(second), looksOf(first));
  assert.equal(JSON.stringify(f.rows()), rows);
  assert.equal(second.body.data.pickId, null, 'nothing changed, so there is no pick to undo');
  assert.equal(f.picks().length, 1);
});

test('Mix: his own picks are locked and kept exactly as they are; the rest is mixed around them', async () => {
  const f = setup();
  await call(f.router, 'PUT', f.url('/looks/s2'), { look: 'text', rev: 0 });
  const kept = f.rows().find((r) => r.line_id === 's2');
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.deepEqual(f.rows().find((r) => r.line_id === 's2'), kept, 'the row of his line is untouched, rev and time too');
  assert.ok(noNeighboursEqual(looksOf(reply)));
  assert.ok(reply.body.data.notes.includes('Kept 1 you chose.'));
});

test('Mix then Undo (P1B) puts every line back, deep-equal: after a plan, and from a script with no looks', async () => {
  const fresh = setup();
  const reply = await fresh.mix({ mode: 'mix', revs: await fresh.revsNow() });
  const undone = await fresh.undo(reply.body.data.pickId);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual(fresh.rows(), [], 'a script that had no looks has none again');

  const f = setup();
  await f.plan();
  await call(f.router, 'PUT', f.url('/looks/s3'), { look: 'screen', rev: (await f.revsNow()).s3 });
  const snapshot = JSON.stringify(f.rows());
  const mixed = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.notEqual(JSON.stringify(f.rows()), snapshot, 'the mix changed something');
  const back = await f.undo(mixed.body.data.pickId);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(JSON.stringify(f.rows()), snapshot, 'every row is back, rev and time too');
  assert.equal(back.body.data.kept.length, 0);
});

test('Mix: a line he changed after the mix stays his when the mix is undone; the rest goes back', async () => {
  const f = setup();
  await f.plan();
  const snapshot = f.rows();
  const mixed = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  const target = mixed.body.data.lines.find((l, i) => l.look !== snapshot[i].look);
  assert.ok(target, 'the mix changed at least one line');
  await call(f.router, 'PUT', f.url(`/looks/${target.lineId}`), { look: target.look === 'text' ? 'face' : 'text', rev: target.rev });
  const back = await f.undo(mixed.body.data.pickId);
  assert.equal(back.status, 200);
  assert.deepEqual(back.body.data.kept, [target.lineId]);
});

test('Mix never writes Paper drawing, even when Paper drawing can be made', async () => {
  const f = setup({
    settingsPatch: { risoReels: { enabled: true } },
    deps: { ...SIGNAL_DEPS, signals: { hasSource: true, hinglish: true, risoPack: { sha12: 'abcdef123456' }, shotAdapters: ['face', 'text', 'screen', 'riso', '3d', 'clip'] } },
  });
  const state = (await f.get()).body.data;
  assert.equal(state.availability.riso.available, true, 'the test set-up makes Paper drawing available');
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.ok(!looksOf(reply).includes('riso'));
  assert.ok(f.rows().every((r) => r.look !== 'riso'));
});

test('Mix never writes 3D while 3D cannot go into the video, even when 3D can be made; it says why it left 3D out', async () => {
  const f = setup({
    settingsPatch: { engineReels: { enabled: true } },
    deps: { ...SIGNAL_DEPS, signals: { hasSource: true, shotAdapters: ['face', 'text', 'screen', 'riso', '3d', 'clip'] } },
  });
  const state = (await f.get()).body.data;
  assert.equal(state.availability['3d'].available, true, 'the test set-up makes 3D available');
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.ok(!looksOf(reply).includes('3d'));
  assert.ok(f.rows().every((r) => r.look !== '3d'));
  assert.ok(reply.body.data.skipped.some((s) => s.look === '3d' && /cannot go into the video yet/.test(s.reason)), JSON.stringify(reply.body.data.skipped));
});

// ---- POST mix: One look ----

test('One look: every line gets it as HIS pick (source owner, actor owner), over his earlier picks too, as one pick', async () => {
  const f = setup();
  await call(f.router, 'PUT', f.url('/looks/s2'), { look: 'screen', rev: 0 });
  const reply = await f.mix({ mode: 'one', look: 'text', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['lines', 'notes', 'pickId', 'skipped']);
  assert.ok(reply.body.data.lines.every((l) => l.look === 'text' && l.source === 'owner' && l.reason === ''));
  assert.ok(f.rows().every((r) => r.look === 'text' && r.source === 'owner'));
  const pick = f.picks().at(-1);
  assert.deepEqual([pick.kind, pick.actor, pick.reason, f.picks().length], ['look', 'owner', 'You chose one look for all lines.', 1]);
  assert.equal(reply.body.data.pickId, pick.id);
});

test('One look then Undo puts every line back, deep-equal, his own picks included', async () => {
  const f = setup();
  await call(f.router, 'PUT', f.url('/looks/s2'), { look: 'screen', rev: 0 });
  await f.plan();
  const snapshot = JSON.stringify(f.rows());
  const reply = await f.mix({ mode: 'one', look: 'face', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.notEqual(JSON.stringify(f.rows()), snapshot);
  const back = await f.undo(reply.body.data.pickId);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(JSON.stringify(f.rows()), snapshot);
});

test('One look on a look that cannot be made: 409 look_unavailable with the reason and what to do; nothing written', async () => {
  const f = setup();
  const before = approvalState(f.db, f.id);
  for (const look of ['3d', 'clip', 'riso']) {
    const reply = await f.mix({ mode: 'one', look, revs: await f.revsNow() });
    assert.equal(reply.status, 409, look);
    assert.equal(reply.body.error.code, 'look_unavailable');
    assert.ok(reply.body.error.message.length > 10 && reply.body.error.hint.length > 10, look);
    assert.deepEqual(Object.keys(reply.body.error.details).sort(), ['fix', 'look', 'reason']);
    assert.equal(/[A-Za-z]:\\|\/Users\//.test(JSON.stringify(reply.body.error)), false, 'no path in an error');
  }
  assert.deepEqual(f.rows(), []);
  assert.equal(f.picks().length, 0);
  assert.equal(approvalState(f.db, f.id), before);
});

test('One look "Your face" on a full AI video is a 409 (it has no face video)', async () => {
  const f = setup({ presenter: null });
  const reply = await f.mix({ mode: 'one', look: 'face', revs: await f.revsNow() });
  assert.deepEqual([reply.status, reply.body.error.code], [409, 'look_unavailable']);
});

test('Mix on a full AI video with no looks yet: the plan it starts from has no face, and no line ends as Your face', async () => {
  const f = setup({ presenter: null });
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  const looks = looksOf(reply);
  assert.equal(looks.length, f.lineIds.length);
  assert.ok(looks.every((l) => l !== 'face'), `looks: ${looks}`);
});

test('One look "Paper drawing" is allowed when it can be made: it is his explicit choice', async () => {
  const f = setup({
    settingsPatch: { risoReels: { enabled: true } },
    deps: { ...SIGNAL_DEPS, signals: { hasSource: true, hinglish: true, risoPack: { sha12: 'abcdef123456' }, shotAdapters: ['face', 'text', 'screen', 'riso'] } },
  });
  const reply = await f.mix({ mode: 'one', look: 'riso', revs: await f.revsNow() });
  assert.equal(reply.status, 201);
  assert.ok(f.rows().every((r) => r.look === 'riso' && r.source === 'owner'));
});

// ---- revs ----

test('stale revs: 409 and nothing is written; fresh revs go through', async () => {
  const f = setup();
  await f.plan();
  const seen = await f.revsNow();
  await call(f.router, 'PUT', f.url('/looks/s1'), { look: 'screen', rev: seen.s1 }); // another window changed s1
  const before = JSON.stringify([f.rows(), f.picks()]);
  const stale = await f.mix({ mode: 'mix', revs: seen });
  assert.deepEqual([stale.status, stale.body.error.message], [409, STALE]);
  assert.equal(JSON.stringify([f.rows(), f.picks()]), before);
  assert.equal((await f.mix({ mode: 'mix', revs: await f.revsNow() })).status, 201);
});

test('revs that leave a line out, or name a line that is not there, are stale', async () => {
  const f = setup();
  const seen = await f.revsNow();
  const { s1, ...missing } = seen;
  assert.equal((await f.mix({ mode: 'mix', revs: missing })).status, 409);
  assert.equal((await f.mix({ mode: 'mix', revs: { ...seen, s99: 0 } })).status, 409);
  assert.equal((await f.mix({ mode: 'one', look: 'text', revs: { ...seen, s99: 0 } })).status, 409);
  assert.equal(f.rows().length, 0);
  assert.equal(s1, 0);
});

test('revs: a line id of "__proto__" never pollutes anything; it is just a line that is not there', async () => {
  const f = setup();
  const seen = await f.revsNow();
  const raw = JSON.stringify({ mode: 'mix', revs: seen, versionId: currentVersion(f.db, f.id).id }).replace('"revs":{', '"revs":{"__proto__":0,');
  assert.match(raw, /"__proto__":0/);
  const reply = await f.mix(raw);
  assert.deepEqual([reply.status, reply.body.error.message], [409, STALE]);
  const objectValue = await f.mix('{"mode":"mix","revs":{"__proto__":{"polluted":"yes"}}}');
  assert.equal(objectValue.status, 422, 'a revision must be a whole number');
  const constructor = await f.mix('{"mode":"mix","revs":{"constructor":{"prototype":{"polluted":"yes"}}}}');
  assert.equal(constructor.status, 422);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(Object.prototype, '__proto__'), true, 'the real __proto__ accessor is still there, untouched');
  assert.equal(f.rows().length, 0);
});

test('revs: ids and numbers are checked (shape of an id, whole numbers, at most 50 lines, a plain object)', async () => {
  const f = setup();
  const bad = [
    { 'a b': 0 }, { [`x${'y'.repeat(80)}`]: 0 }, { '': 0 }, { s1: -1 }, { s1: 1.5 }, { s1: '1' }, { s1: null }, { s1: 2 ** 60 },
    Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`s${i}`, 0])), [], 'x', 5, null,
  ];
  for (const revs of bad) assert.equal((await f.mix({ mode: 'mix', revs })).status, 422, JSON.stringify(revs).slice(0, 60));
  assert.equal(f.rows().length, 0);
});

test('One look needs the revisions the screen saw: without them it is a 422 and writes nothing; with stale ones a 409', async () => {
  const f = setup();
  await f.plan();
  const seen = await f.revsNow();
  const before = JSON.stringify([f.rows(), f.picks()]);
  const none = await f.mix({ mode: 'one', look: 'text' });
  assert.equal(none.status, 422);
  assert.match(none.body.error.message, /revision/i);
  await call(f.router, 'PUT', f.url('/looks/s1'), { look: 'screen', rev: seen.s1 }); // another window picked a look for s1
  const lost = JSON.stringify([f.rows(), f.picks()]);
  const stale = await f.mix({ mode: 'one', look: 'text', revs: seen });
  assert.deepEqual([stale.status, stale.body.error.message], [409, STALE]);
  assert.equal(JSON.stringify([f.rows(), f.picks()]), lost, 'the other window\'s pick was not replaced');
  assert.notEqual(lost, before);
  assert.equal((await f.mix({ mode: 'one', look: 'text', revs: await f.revsNow() })).status, 201);
  const rowsNow = JSON.stringify([f.rows(), f.picks()]);
  assert.equal((await f.mix({ mode: 'mix' })).status, 422, 'Mix needs the revs too (P01): a Mix with none could undo a pick made in another window');
  assert.equal(JSON.stringify([f.rows(), f.picks()]), rowsNow, 'a refused Mix writes nothing');
});

// ---- Mix and the page of each line ----

const withPageOnLine3 = (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 2 ? { ...s, broll: { kind: 'page', assetId: 'ast_page1', page: { marks: [{ text: 'a line of the page' }] } } } : s)) });

test('Mix gives Real screen only to a line that has a page to show (the video having a source is not enough)', async () => {
  const none = setup();
  const noPage = await none.mix({ mode: 'mix', revs: await none.revsNow() });
  assert.equal(noPage.status, 201);
  assert.ok(!looksOf(noPage).includes('screen'), `no line has a page: ${looksOf(noPage)}`);
  assert.ok(noNeighboursEqual(looksOf(noPage)));

  const f = setup({ mutate: withPageOnLine3 });
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() });
  const looks = looksOf(reply);
  assert.ok(looks.every((look, i) => look !== 'screen' || i === 2), `screen only on the line with the page: ${looks}`);
  assert.ok(noNeighboursEqual(looks));
});

test('One look "Real screen" is still his explicit choice for every line', async () => {
  const f = setup();
  assert.equal((await f.mix({ mode: 'one', look: 'screen', revs: await f.revsNow() })).status, 201);
});

// ---- the slow reads are shared (the screen polls every 3 s, from the laptop and the phone) ----

test('the slow PC readers run once a minute, the history once a quarter minute, not once a call', async () => {
  const f = setupScript();
  const calls = { engine: 0, pack: 0, kaggle: 0, samples: 0 };
  const deps = {
    engineMissing: async () => { calls.engine += 1; return []; },
    hasBrowser: () => true,
    risoPack: () => { calls.pack += 1; return null; },
    kaggleOver: () => { calls.kaggle += 1; return false; },
    samples: (db) => { calls.samples += 1; return allSamples(db); },
    signals: { hasSource: true },
  };
  let clock = 1_000_000;
  let settings = f.settings;
  const router = createRouter();
  registerLooksMake(router, { db: f.db, getSettings: () => settings, secrets: null, log: quiet }, { checks: () => OK_CHECKS, deps, now: () => clock });
  const make = () => call(router, 'GET', `/api/content/${f.item.id}/make`, undefined);
  const phone = () => call(router, 'GET', `/api/content/${f.item.id}/make`, undefined, { phone: true });
  await make();
  await phone();
  await call(router, 'GET', `/api/content/${f.item.id}/looks/estimates`);
  assert.deepEqual(calls, { engine: 1, pack: 1, kaggle: 1, samples: 1 }, 'three reads, one pass over the slow things');
  clock += 16_000;
  await make();
  assert.deepEqual(calls, { engine: 1, pack: 1, kaggle: 1, samples: 2 }, 'the history is fresh again after 15 s');
  settings = { ...settings, engineReels: { ...settings.engineReels, enabled: !settings.engineReels?.enabled } };
  await make();
  assert.equal(calls.engine, 2, 'a changed 3D setting is read at once');
  clock += 50_000;
  await make();
  assert.deepEqual(calls, { engine: 2, pack: 2, kaggle: 2, samples: 3 }, 'what is older than a minute is read again (the 3D answer was only 50 s old)');
  assert.equal((await make()).body.data.availability.screen.available, true);
});

test('a reader that failed is not remembered: the next call tries again', async () => {
  const f = setupScript();
  let calls = 0;
  // 3D reads the 3D set-up (the cached reader); its maker is named here so the set-up is what decides.
  const deps = { engineMissing: async () => { calls += 1; if (calls === 1) throw new Error('cannot look'); return []; }, hasBrowser: () => true, risoPack: () => null, kaggleOver: () => false, signals: { hasSource: true, shotAdapters: ['face', 'text', 'screen', '3d'] } };
  const settings = { ...f.settings, engineReels: { ...(f.settings.engineReels ?? {}), enabled: true } };
  const router = createRouter();
  registerLooksMake(router, { db: f.db, getSettings: () => settings, secrets: null, log: quiet }, { checks: () => OK_CHECKS, deps, now: () => 5 });
  const read = async () => (await call(router, 'GET', `/api/content/${f.item.id}/make`)).body.data.availability['3d'].available;
  assert.equal(await read(), null, 'not checked');
  assert.equal(await read(), true, 'checked on the second call');
  assert.equal(calls, 2);
});

// ---- refusals ----

test('the body is strict: unknown keys, a bad mode or look, a look with Mix, no look with One look: 422; bad JSON: 400', async () => {
  const f = setup();
  const bodies = [{ mode: 'mix', extra: 1 }, { mode: 'all' }, {}, { mode: 'one' }, { mode: 'one', look: 'nope' }, { mode: 'mix', look: 'text' }, { mode: 'mix', look: 5 }, [], 'null', '"mix"'];
  for (const body of bodies) assert.equal((await f.mixRaw(body)).status, 422, JSON.stringify(body));
  assert.equal((await f.mixRaw('{not json')).status, 400);
  assert.equal(f.rows().length, 0);
});

test('a video from his recording is a 409 not_make_video; a video with no script is a 409; an unknown video is a 404', async () => {
  const f = recordingVideo();
  const router = createRouter();
  registerLooksMake(router, { db: f.db, getSettings: () => f.settings, secrets: null, log: quiet }, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  const rec = await call(router, 'POST', `/api/content/${f.id}/looks/mix`, { mode: 'mix', revs: {}, versionId: currentVersion(f.db, f.id)?.id });
  assert.deepEqual([rec.status, rec.body.error.code], [409, 'not_make_video']);
  assert.match(rec.body.error.message, /recording/);
  const item = createContentItem(f.db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const none = await call(router, 'POST', `/api/content/${item.id}/looks/mix`, { mode: 'mix', revs: {}, versionId: currentVersion(f.db, item.id)?.id });
  assert.deepEqual([none.status, none.body.error.code], [409, 'conflict']);
  assert.equal((await call(router, 'POST', '/api/content/cnt_nope/looks/mix', { mode: 'mix', revs: {} })).status, 404);
  assert.equal((await call(router, 'POST', '/api/content/bad%20id/looks/mix', { mode: 'mix', revs: {} })).status, 422);
});

test('the phone cannot Mix or choose One look (403, nothing written); the phone still reads', async () => {
  const f = setup();
  const reply = await f.mix({ mode: 'mix', revs: await f.revsNow() }, { phone: true });
  assert.deepEqual([reply.status, reply.body.error.code], [403, 'laptop_only']);
  assert.equal(f.rows().length, 0);
  assert.equal(phoneBlocked('POST', f.url('/looks/mix')), true, 'src/web/phone.js blocks it before the route');
  assert.equal(phoneBlocked('GET', f.url('/make')), false);
  assert.equal(phoneBlocked('GET', f.url('/looks/estimates')), false);
});

test('CSRF: a Mix without the token is refused by the guard; the laptop with the token goes through', () => {
  const guard = createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
  const laptop = (headers) => ({ method: 'POST', headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, ...headers } });
  const url = new URL('/api/content/cnt_1/looks/mix', 'http://127.0.0.1:8787');
  assert.throws(() => guard(laptop({}), url), (e) => e.status === 403 && e.code === 'csrf');
  assert.throws(() => guard(laptop({ 'x-csrf-token': 'wrong' }), url), (e) => e.status === 403 && e.code === 'csrf');
  assert.deepEqual(guard(laptop({ 'x-csrf-token': 'csrf' }), url), { viaPhone: false });
});

test('the same video cannot be mixed by a write that raced it: a rev changed under the Mix is a 409, not an overwrite', async () => {
  const f = setup();
  await f.plan();
  const seen = await f.revsNow();
  f.db.run("UPDATE line_looks SET rev = rev + 1 WHERE content_id = ? AND line_id = 's1'", f.id);
  assert.equal((await f.mix({ mode: 'mix', revs: seen })).status, 409);
});

// ---- the rules under the routes ----

test('the guard of an AI write refuses only Paper drawing: 3D is allowed (the mixer may pick it once it can be made)', () => {
  const f = setupScript();
  const entry = (look) => ({ lineId: 's1', look, reason: 'x', textHash: lineHash(f.pkg.scenes[0].narration), words: wordsOf(f.pkg.scenes[0].narration), rev: listRows(f.db, f.item.id)[0]?.rev ?? 0 });
  const write = (look, source) => applyPlan(f.db, { contentId: f.item.id, versionId: f.version.id, entries: [entry(look)], source });
  assert.throws(() => write('riso', 'ai'), (e) => e.status === 422 && /Paper drawing/.test(e.message));
  assert.equal(listRows(f.db, f.item.id).length, 0, 'a refused write leaves nothing behind');
  assert.equal(write('3d', 'ai').after[0].look, '3d');
  assert.equal(write('riso', 'owner').after[0].look, 'riso', 'he may pick it');
});

// ---- wiring ----

test('the Make screen shares the preflight\'s 60-second answer: the checks run once for both routes', async () => {
  let runs = 0;
  let clock = 1_000;
  const router = createRouter();
  const read = registerPreflight(router, { db: {}, getSettings: () => ({}) }, { run: () => { runs += 1; return OK_CHECKS; }, now: () => clock });
  assert.equal(typeof read, 'function');
  assert.deepEqual((await call(router, 'GET', '/api/preflight')).body.data.checks, OK_CHECKS);
  assert.equal(read(), OK_CHECKS);
  assert.equal(runs, 1);
  clock += PREFLIGHT_CACHE_MS;
  read();
  assert.equal(runs, 2);
});

test('server.js registers the routes with the shared 60-second preflight answer', () => {
  const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ registerLooksMake \} from '\.\/web\/api-looks-make\.js';/);
  assert.match(source, /registerLooksMake\(router, ctx, \{ checks: preflightChecks \}\)/);
  assert.match(source, /const preflightChecks = registerPreflight\(router, ctx\)/);
});

// ---- S4a (C1): the names the Make screen reads for the full-size shot, over the real route -----------------------------------------------------------
// shotPromotion (boolean, beside canWrite) and, on each 3D shot that has its preview state, master { state, position, progress, bytes, error } and saved.

const MASTER_KEYS = ['bytes', 'error', 'jobId', 'position', 'progress', 'state'];
/** The preview file of a succeeded preview job where the preview route (and the Make read) look for it: the scratch folder of the world. */
function putPreviewFile(w, entry, result) {
  const target = path.join(w.scratch, entry.reelId, ...result.previewFile.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.alloc(result.bytes - 8)]));
}

test('GET /make: shotPromotion is a boolean that follows the switch (default false)', async () => {
  const off = setup();
  assert.equal((await off.get()).body.data.shotPromotion, false);
  const on = setup({ settingsPatch: { engineReels: { enabled: true, shotPromotion: true } } });
  assert.equal((await on.get()).body.data.shotPromotion, true);
  assert.equal((await on.get('/make', { phone: true })).body.data.shotPromotion, true, 'the phone reads the switch too');
});

test('GET /make: a 3D line with its preview ready and a master queued sends master { state, position, progress, bytes, error, jobId } and saved, beside the preview\'s own fields', async (t) => {
  const w = world3d(t);
  setLook(w, 's1', '3d');
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  putPreviewFile(w, preview, finishPreview(w, preview));
  const master = queueShotJob(w, { mode: 'master', status: 'queued' });
  const reply = await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`);
  assert.equal(reply.status, 200);
  const d = reply.body.data;
  assert.equal(d.shotPromotion, true);
  const s1 = d.shots.find((s) => s.lineId === 's1');
  assert.equal(s1.state, 'ready', 'the preview fields are as before');
  assert.equal(s1.previewUrl, `/api/engine-reels/preview/${preview.job.id}`);
  assert.deepEqual(Object.keys(s1.master).sort(), MASTER_KEYS);
  assert.deepEqual({ ...s1.master }, { state: 'queued', position: 1, progress: null, bytes: null, error: null, jobId: master.job.id });
  assert.equal(s1.saved, null);
  assert.ok(d.shots.filter((s) => s.look !== '3d').every((s) => !('master' in s)), 'a line that is not 3D has no master');
});

test('GET /make with the switch off: a 3D line with its preview and a master but no saved shot sends neither master nor saved (review fix, HIGH 1)', real, async (t) => {
  const w = world3d(t, { promotion: false });
  setLook(w, 's1', '3d');
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  putPreviewFile(w, preview, finishPreview(w, preview));
  await finishMaster(w, queueShotJob(w, { mode: 'master', status: 'queued' }));
  const d = (await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`)).body.data;
  assert.equal(d.shotPromotion, false);
  const s1 = d.shots.find((s) => s.lineId === 's1');
  assert.equal(s1.state, 'ready', 'the preview is as before');
  assert.deepEqual([('master' in s1), ('saved' in s1)], [false, false]);
});

test('GET /make with the switch off: a 3D line that already has a saved shot sends `saved` (the reader\'s verdict) and no master, so the screen can say so (S4a fix 9)', real, async (t) => {
  const w = world3d(t, { promotion: false });
  setLook(w, 's1', '3d');
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  putPreviewFile(w, preview, finishPreview(w, preview));
  await finishMaster(w, queueShotJob(w, { mode: 'master', status: 'queued' }));
  await plantSaved(t, w);
  const d = (await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`)).body.data;
  assert.equal(d.shotPromotion, false);
  const s1 = d.shots.find((s) => s.lineId === 's1');
  assert.equal(s1.state, 'ready', 'the preview is as before');
  assert.equal('master' in s1, false, 'no master key while the switch is off');
  assert.equal(typeof s1.saved?.verdict, 'string', 'saved is the reader\'s verdict');
  assert.doesNotMatch(JSON.stringify(s1), /[A-Za-z]:[\\/]/, 'no path reaches the screen');
});

test('GET /make: master.jobId is the master job\'s id (queued, then failed with its plain message and no error code), and null while the line has no master job (S4a fix 10)', real, async (t) => {
  const w = world3d(t);
  setLook(w, 's1', '3d');
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  putPreviewFile(w, preview, finishPreview(w, preview));
  const board = async () => (await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`)).body.data.shots.find((s) => s.lineId === 's1');
  assert.deepEqual([(await board()).master.state, (await board()).master.jobId], ['none', null]);
  const master = queueShotJob(w, { mode: 'master', status: 'queued' });
  const queued = await board();
  assert.deepEqual([queued.master.state, queued.master.jobId], ['queued', master.job.id]);
  setStatus(w, master.job.id, 'failed');
  w.db.run('UPDATE jobs SET last_error = ? WHERE id = ?', 'Not enough free memory to render. Close other programs.', master.job.id);
  const failed = await board();
  assert.deepEqual([failed.master.state, failed.master.jobId], ['failed', master.job.id]);
  assert.deepEqual(Object.keys(failed.master.error).sort(), ['fix', 'message']);
});

test('GET /make: a master already saved to the line sends saved as { verdict, reason } of the reader (verified), and master.state "saved"', real, async (t) => {
  // The first line is two words, so the board's length for it is under a second and the shot is the 1 s minimum: the 1 s test master fits it, whatever the script's pace.
  const w = world3d(t, { mutate: (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : s)) }) });
  setLook(w, 's1', '3d');
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  putPreviewFile(w, preview, finishPreview(w, preview));
  const master = queueShotJob(w, { mode: 'master', status: 'queued' });
  await finishMaster(w, master);
  await plantSaved(t, w);
  const s1 = (await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`)).body.data.shots.find((s) => s.lineId === 's1');
  assert.equal(s1.master.state, 'saved');
  assert.deepEqual({ ...s1.saved }, { verdict: 'verified', reason: null });
  assert.equal(s1.master.jobId, master.job.id, 'the id of the master job, for the Save button after a reload (S4a fix 10)');
  assert.doesNotMatch(JSON.stringify(s1), /[A-Za-z]:[\\/]/, 'no path reaches the screen');
});
