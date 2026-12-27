// P1D D2: nothing on the Make screen takes an approval back. After Mix, One look, a pick for one line, Undo and every read, an
// approved video keeps its approval (revoked_at stays NULL), its approved version, its scheduled post and its version count.
// Only "Next: Check" (PR D8) makes a new version. (A remake of one shot, and its job, are the last test: PR D3.)
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerAiPicks } from '../src/web/api-ai-picks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { claimNext, fail as fail_ } from '../src/jobs/queue.js';
import { shotRenderJob } from '../src/jobs/shot-render-job.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript, approveAndSchedule, approvalState } from './looks-make-helpers.js';
import { callRoute, plantSaved, real, routesOf, setLook, world3d } from './looks-master-helpers.js';

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.viaPhone = false;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

// The shots here are made on line s1 like on any line: laid out split, because the remake route refuses a shot on the opening of a face-first video (test/api-shots-remake-block.test.js).
const SPLIT = Object.freeze({ mode: 'camera', assetId: 'ast_face1', layout: 'split' });

function approvedVideo() {
  const f = setupScript({ presenter: SPLIT });
  const version = approveAndSchedule(f);
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerAiPicks(router, ctx);
  registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  const id = f.item.id;
  const revs = async () => Object.fromEntries((await call(router, 'GET', `/api/content/${id}/make`)).body.data.lines.map((l) => [l.lineId, l.rev]));
  const shown = async () => (await call(router, 'GET', `/api/content/${id}/make`)).body.data.versionId; // the version the screen shows
  return { ...f, router, id, version, call: (m, p, b) => call(router, m, `/api/content/${id}${p}`, b), revs, shown };
}

test('an approved, scheduled video keeps its approval through Mix, One look, a pick, Undo and every read', async () => {
  const f = approvedVideo();
  const before = approvalState(f.db, f.id);
  const approval = () => f.db.get("SELECT revoked_at, revoked_reason FROM approvals WHERE id = 'apr_d2'");
  const post = () => f.db.get("SELECT state, version_id, scheduled_at, last_error FROM posts WHERE id = 'pst_d2'");
  const postBefore = post();
  const check = (step) => {
    assert.equal(approval().revoked_at, null, `${step}: the approval is still there`);
    assert.equal(f.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', f.id).v, f.version.id, `${step}: the approved version is the same`);
    assert.deepEqual(post(), postBefore, `${step}: the scheduled post is unchanged`);
    assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n, 2, `${step}: no new version`);
    assert.equal(approvalState(f.db, f.id), before, `${step}: nothing else of the approval changed (jobs too)`);
  };
  assert.equal(postBefore.state, 'scheduled');

  const mixed = await f.call('POST', '/looks/mix', { mode: 'mix', revs: await f.revs(), versionId: await f.shown() });
  assert.equal(mixed.status, 201);
  check('after Mix');

  const pick = await f.call('PUT', '/looks/s1', { look: 'text', rev: (await f.revs()).s1 });
  assert.equal(pick.status, 200);
  check('after a pick for one line');

  const one = await f.call('POST', '/looks/mix', { mode: 'one', look: 'screen', revs: await f.revs(), versionId: await f.shown() });
  assert.equal(one.status, 201);
  check('after One look');

  assert.equal((await f.call('GET', '/looks/estimates')).status, 200);
  assert.equal((await f.call('GET', '/make')).status, 200);
  check('after the reads');

  const undone = await call(f.router, 'POST', `/api/ai-picks/${one.body.data.pickId}/undo?content=${f.id}`, {});
  assert.equal(undone.status, 200);
  check('after Undo of One look');
});

test('a Mix that is refused (stale, unavailable look) changes no approval either', async () => {
  const f = approvedVideo();
  const before = approvalState(f.db, f.id);
  assert.equal((await f.call('POST', '/looks/mix', { mode: 'mix', revs: { s1: 9 }, versionId: await f.shown() })).status, 409);
  assert.equal((await f.call('POST', '/looks/mix', { mode: 'one', look: '3d', revs: await f.revs(), versionId: await f.shown() })).status, 409);
  assert.equal(approvalState(f.db, f.id), before);
});

test('a remake of one shot, and the job it makes (here one that fails), take no approval back and add no version', async () => {
  const f = approvedVideo();
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet };
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS }));
  const withoutJobs = () => { const s = JSON.parse(approvalState(f.db, f.id)); delete s.jobs; return JSON.stringify(s); };
  const before = withoutJobs();
  const pick = await f.call('PUT', '/looks/s1', { look: 'screen', rev: (await f.revs()).s1 });
  assert.equal(pick.status, 200);
  const afterPick = withoutJobs();
  assert.equal(afterPick, before);
  const remade = await call(router, 'POST', `/api/content/${f.id}/shots/s1/remake`, { versionId: await f.shown() });
  assert.equal(remade.status, 202);
  assert.equal((await call(router, 'POST', `/api/content/${f.id}/shots/s2/remake`, { look: 'text', versionId: await f.shown() })).status, 200);
  assert.equal(withoutJobs(), before, 'after the remakes');
  const job = claimNext(f.db, 'w', 60_000);
  await shotRenderJob({ db: f.db, settings: f.settings, payload: job.payload, log: () => {} }).catch((err) => fail_(f.db, job.id, err));
  assert.equal(f.db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'failed', 'the video has no page to show: the job fails plainly');
  assert.equal(withoutJobs(), before, 'after the job');
  assert.equal(f.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_d2'").revoked_at, null);
});

test('P07 C3: the 3D Apply is the only action that takes an approval back: reads, a refused Mix and an Apply that was not confirmed leave everything as it was; the confirmed one revokes once', real, async (t) => {
  const w = world3d(t, { mutate: (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((x, i) => (i === 0 ? { ...x, narration: 'Hello DeepSeek.' } : x)) }) }); // split: a 3D shot may open it (a face-first opening is refused: looks-shot-blocks.test.js)
  setLook(w, 's1', '3d');
  for (const id of w.lineIds.slice(1)) setLook(w, id, 'text');
  const planted = await plantSaved(t, w);
  approveAndSchedule(w);
  const router = routesOf(w);
  const id = w.item.id;
  const before = approvalState(w.db, id);
  const made = async () => (await callRoute(router, 'GET', `/api/content/${id}/make`)).body.data;
  const shown = await made();
  assert.equal(approvalState(w.db, id), before, 'after the read');
  assert.equal((await callRoute(router, 'GET', `/api/content/${id}/looks/estimates`)).status, 200);
  const revs = Object.fromEntries(shown.lines.map((l) => [l.lineId, l.rev]));
  assert.equal((await callRoute(router, 'POST', `/api/content/${id}/looks/mix`, { mode: 'mix', revs: { s1: 99 }, versionId: shown.versionId })).status, 409);
  assert.equal(approvalState(w.db, id), before, 'after a refused Mix');
  const asked = await callRoute(router, 'POST', `/api/content/${id}/looks/apply`, { revs, versionId: shown.versionId });
  assert.equal(asked.body.error.code, 'needs_confirm');
  assert.equal(approvalState(w.db, id), before, 'after an Apply that was not confirmed');
  assert.equal(w.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_d2'").revoked_at, null);
  const sent = await callRoute(router, 'POST', `/api/content/${id}/looks/apply`, { revs, versionId: shown.versionId, confirm: true, confirmThreeD: true });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  assert.ok(w.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_d2'").revoked_at, 'the OK was taken back');
  assert.equal(w.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', id).v, null);
  assert.equal(w.db.get("SELECT state FROM posts WHERE id = 'pst_d2'").state, 'cancelled', 'the scheduled post was stopped');
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n, 3, 'one version for the whole Apply');
  assert.ok(planted.id);
});
