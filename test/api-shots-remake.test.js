// P1D D3: POST /api/content/:id/shots/:lineId/remake and GET .../preview (src/web/api-shots-make.js).
// Rules: laptop only; the checks run in a fixed order and each refusal says what to do; Your face and Text card answer ready with no
// job; a remake adds no version, changes no look, no approval, no post; the preview is served only from its own folder.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { phoneBlocked } from '../src/web/phone.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { looksView } from '../src/looks/service.js';
import { secondsOf, tooLongFor3d } from '../src/looks/line-seconds.js';
import { REMAKES_PER_VIDEO, WAITING_PER_VIDEO } from '../src/looks/limits.js';
import { previewsRoot, savePreview } from '../src/looks/preview-files.js';
import { enqueue } from '../src/jobs/queue.js';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { quiet } from './p1b-fixtures.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { DISK_BLOCKED, OK_CHECKS, SIGNAL_DEPS, approvalState, approveAndSchedule, setupScript, shotJob } from './looks-make-helpers.js';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 5)]);
const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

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

// The shots of these tests are made on line s1 as on any line, so the video is laid out split by default: on the opening point of a face-first video no shot can show
// (shot-blocks.js), and the remake route refuses one (test/api-shots-remake-block.test.js). `presenter` = a camera presenter in the split layout unless a test says otherwise.
const SPLIT = Object.freeze({ mode: 'camera', assetId: 'ast_face1', layout: 'split' });

function setup({ presenter = SPLIT, checks = OK_CHECKS, deps = SIGNAL_DEPS, engine = false, mutate } = {}) {
  const f = setupScript({ presenter, ...(mutate ? { mutate } : {}) });
  if (engine) f.settings = { ...f.settings, engineReels: { ...f.settings.engineReels, enabled: true } }; // 3D reels switched on
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  const shared = registerLooksMake(router, ctx, { checks: () => checks, deps });
  registerShotsMake(router, ctx, shared);
  const id = f.item.id;
  const entry = (lineId, look) => {
    const scene = f.pkg.scenes.find((s) => s.id === lineId);
    return { lineId, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: listRows(f.db, id).find((r) => r.line_id === lineId || r.lineId === lineId)?.rev ?? 0 };
  };
  return {
    ...f, router, id,
    setLook: (lineId, look) => applyPlan(f.db, { contentId: id, versionId: f.version.id, entries: [entry(lineId, look)], source: 'owner', actor: 'owner', replaceOwner: true }),
    // The page sends the version it showed; here the "page" has just loaded the current one (so a test that makes a new version and then
    // remakes is a reloaded page). { raw: true } sends the body exactly as given.
    remake: (lineId, body = {}, o) => {
      const withVersion = !o?.raw && body && typeof body === 'object' && !Array.isArray(body) && !('versionId' in body);
      return call(router, 'POST', `/api/content/${id}/shots/${lineId}/remake`, withVersion ? { ...body, versionId: currentVersion(f.db, id)?.id } : body, o);
    },
    preview: (lineId, look = 'screen', o) => call(router, 'GET', `/api/content/${id}/shots/${lineId}/preview?look=${look}`, undefined, o),
    jobs: () => f.db.all("SELECT * FROM jobs WHERE type = 'shot.render' ORDER BY created_at, rowid"),
    versions: () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n,
  };
}

/** The approval and the posts as they are, without the job count (a remake adds a job on purpose). */
const approvalOnly = (db, id) => { const s = JSON.parse(approvalState(db, id)); delete s.jobs; return JSON.stringify(s); };

// ---- a heavy look: Real screen ----

test('remake of a Real screen shot: 202 { shot, job }, one shot.render job for this line and its words, first in the queue', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  const reply = await f.remake('s2');
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['job', 'shot']);
  assert.deepEqual(reply.body.data.shot, { lineId: 's2', look: 'screen', state: 'queued', position: 1, ahead: [] });
  const [row] = f.jobs();
  assert.equal(reply.body.data.job.id, row.id);
  assert.deepEqual(Object.keys(reply.body.data.job).sort(), ['id', 'status']);
  const payload = JSON.parse(row.payload_json);
  assert.deepEqual([payload.contentId, payload.versionId, payload.lineId, payload.look, payload.textHash], [f.id, f.version.id, 's2', 'screen', lineHash(f.pkg.scenes[1].narration)]);
  assert.ok(payload.seconds > 0, 'the length of the line goes with the job (the history of its time)');
});

const finish = (f, jobId, status = 'succeeded') => {
  const now = new Date().toISOString();
  f.db.run('UPDATE jobs SET status = ?, started_at = ?, finished_at = ? WHERE id = ?', status, now, now, jobId);
};
const freshOf = (row) => JSON.parse(row.payload_json).fresh;

test('the FIRST make of a Real screen shot is not fresh; a shot made AGAIN (after a finished or failed one) is: fresh:true in the job payload', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  assert.equal((await f.remake('s2')).status, 202);
  const [first] = f.jobs();
  assert.equal(freshOf(first), undefined, 'the first make may use the picture the line shows');
  finish(f, first.id, 'failed'); // a retry after a failed shot is a make again
  assert.equal((await f.remake('s2')).status, 202);
  const [, second] = f.jobs();
  assert.equal(freshOf(second), true);
  finish(f, second.id, 'succeeded');
  assert.equal((await f.remake('s2')).status, 202);
  assert.equal(freshOf(f.jobs()[2]), true);
});

test('Make it again works on a video whose scenes already show a captured page (the picture of the page needs the data folder)', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  const file = path.join(paths.data, 'uploads', 'pages', 'ast_pagex.png');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES ('ast_pagex', 'page_still', ?, 'page.png', 'x', 'web_capture', 'quoted', '[]', ?, ?, '{}')", file, f.id, new Date().toISOString());
  const row = f.db.get('SELECT id, package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', f.id);
  const pkg = JSON.parse(row.package_json);
  pkg.scenes = pkg.scenes.map((s) => (s.id === 's2' ? { ...s, broll: { kind: 'page', assetId: 'ast_pagex', page: { sourceId: 's1', marks: [{ text: 'x' }], stamps: [] } } } : s));
  f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), row.id);
  const reply = await f.remake('s2');
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
});

test('another line, or a job that was cancelled before it started, does not make the next make "again"', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  f.setLook('s3', 'screen');
  assert.equal((await f.remake('s2')).status, 202);
  finish(f, f.jobs()[0].id);
  assert.equal((await f.remake('s3')).status, 202);
  assert.equal(freshOf(f.jobs()[1]), undefined, 'a different line: its first make');
  const f2 = setup();
  f2.setLook('s2', 'screen');
  assert.equal((await f2.remake('s2')).status, 202);
  f2.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", f2.jobs()[0].id);
  assert.equal((await f2.remake('s2')).status, 202);
  assert.equal(freshOf(f2.jobs()[1]), undefined, 'a cancelled job that never ran made nothing');
});

test('after Next: Check (a new version) the shot of a line made before is made AGAIN: fresh:true', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  assert.equal((await f.remake('s2')).status, 202);
  finish(f, f.jobs()[0].id);
  addVersion(f.db, f.id, f.version.package, { createdBy: 'test', note: 'Looks from the Make screen' });
  assert.equal((await f.remake('s2')).status, 202);
  assert.equal(freshOf(f.jobs()[1]), true);
});

test('the browser cannot ask for fresh: a body with it is refused 422 and nothing is queued', async () => {
  const f = setup();
  f.setLook('s2', 'screen');
  const reply = await f.remake('s2', { look: 'screen', fresh: true });
  assert.equal(reply.status, 422, JSON.stringify(reply.body));
  assert.equal(f.jobs().length, 0);
});

test('a shot made again meets the same PC checks: C: blocked refuses it (the 1.2 GB floor), and so does a phone', async () => {
  const f = setup({ checks: DISK_BLOCKED });
  f.setLook('s2', 'screen');
  shotJob(f.db, { contentId: f.id, lineId: 's2', look: 'screen', textHash: lineHash(f.pkg.scenes[1].narration), status: 'succeeded' });
  const before = f.jobs().length;
  const blocked = await f.remake('s2');
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, 'look_unavailable');
  const g = setup();
  g.setLook('s2', 'screen');
  shotJob(g.db, { contentId: g.id, lineId: 's2', look: 'screen', textHash: lineHash(g.pkg.scenes[1].narration), status: 'succeeded' });
  const gBefore = g.jobs().length;
  const phone = await g.remake('s2', {}, { phone: true });
  assert.equal(phone.status, 403);
  assert.equal(phone.body.error.code, 'laptop_only');
  assert.equal(f.jobs().length, before);
  assert.equal(g.jobs().length, gBefore, 'a phone starts nothing');
});

test('remake with a look in the body makes that look, whatever the line shows now; the line keeps its look', async () => {
  const f = setup();
  f.setLook('s1', 'face');
  const before = JSON.stringify(listRows(f.db, f.id));
  const reply = await f.remake('s1', { look: 'screen' });
  assert.equal(reply.status, 202);
  assert.equal(reply.body.data.shot.look, 'screen');
  assert.equal(JSON.stringify(listRows(f.db, f.id)), before);
});

test('the second job waits behind the first: its answer says the place and who is ahead', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  f.setLook('s2', 'screen');
  await f.remake('s1');
  const second = await f.remake('s2');
  assert.deepEqual(second.body.data.shot, { lineId: 's2', look: 'screen', state: 'queued', position: 2, ahead: [{ type: 'shot.render', contentId: f.id, lineId: 's1' }] });
});

test('a remake adds no version and takes no approval or post back; no look changes', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  approveAndSchedule(f);
  const before = approvalOnly(f.db, f.id);
  const rows = JSON.stringify(listRows(f.db, f.id));
  const versions = f.versions();
  assert.equal((await f.remake('s1')).status, 202);
  assert.equal((await f.remake('s1', { look: 'text' })).status, 200);
  assert.equal(approvalOnly(f.db, f.id), before);
  assert.equal(JSON.stringify(listRows(f.db, f.id)), rows);
  assert.equal(f.versions(), versions);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM ai_picks').n, 0, 'no pick is recorded either');
});

// ---- instant looks ----

test('Your face and Text card answer 200 ready at once: no job, no queue', async () => {
  const f = setup();
  f.setLook('s1', 'face');
  f.setLook('s2', 'text');
  for (const [lineId, look] of [['s1', 'face'], ['s2', 'text']]) {
    const reply = await f.remake(lineId);
    assert.equal(reply.status, 200, look);
    assert.deepEqual(reply.body.data, { shot: { lineId, look, state: 'ready', position: null, ahead: [] }, job: null });
  }
  assert.deepEqual(f.jobs(), []);
});

test('an instant look is answered even when the queue is full or the remake cap is reached (it costs nothing)', async () => {
  const f = setup();
  f.setLook('s1', 'text');
  for (let i = 0; i < WAITING_PER_VIDEO; i += 1) shotJob(f.db, { contentId: f.id, lineId: `x${i}`, look: 'screen', textHash: 'h', status: 'queued' });
  for (let i = 0; i < REMAKES_PER_VIDEO; i += 1) shotJob(f.db, { contentId: f.id, lineId: `y${i}`, look: 'screen', textHash: 'h', status: 'succeeded', versionId: f.version.id });
  assert.equal((await f.remake('s1')).status, 200);
});

// ---- the order of the checks and every 409 ----

test('a look that cannot be made now: 409 look_unavailable with the reason and the fix, no job', async () => {
  const f = setup();
  f.setLook('s2', 'screen'); // not s1: an AI clip never opens a video, which is said first
  for (const look of ['3d', 'riso', 'clip']) {
    const reply = await f.remake('s2', { look });
    assert.equal(reply.status, 409, look);
    assert.equal(reply.body.error.code, 'look_unavailable');
    assert.ok(reply.body.error.message.length > 10 && reply.body.error.hint.length > 10);
    assert.equal(reply.body.error.details.look, look);
    assert.equal(/[A-Za-z]:\\|\/Users\//.test(JSON.stringify(reply.body.error)), false);
  }
  assert.deepEqual(f.jobs(), []);
});

test('Real screen with no page to show, or with C: blocked: 409 look_unavailable naming the reason', async () => {
  const noPage = setup({ deps: { ...SIGNAL_DEPS, signals: { hasSource: false } } });
  noPage.setLook('s1', 'screen');
  const a = await noPage.remake('s1');
  assert.deepEqual([a.status, a.body.error.code], [409, 'look_unavailable']);
  assert.match(a.body.error.message, /no web page/);
  const disk = setup({ checks: DISK_BLOCKED });
  disk.setLook('s1', 'screen');
  const b = await disk.remake('s1');
  assert.deepEqual([b.status, b.body.error.code], [409, 'look_unavailable']);
  assert.match(b.body.error.message, /main drive is low/);
  assert.equal((await disk.remake('s1', { look: 'text' })).status, 200, 'Text card needs no disk');
  assert.deepEqual([...noPage.jobs(), ...disk.jobs()], []);
});

test('Your face on a full AI video: 409 look_unavailable (it has no face video)', async () => {
  const f = setup({ presenter: null });
  const reply = await f.remake('s1', { look: 'face' });
  assert.deepEqual([reply.status, reply.body.error.code], [409, 'look_unavailable']);
});

test('a preflight that could not be read: the look is "not checked", so it is refused, never made on a guess', async () => {
  const f = setup({ checks: null });
  f.setLook('s1', 'screen');
  const reply = await f.remake('s1');
  assert.deepEqual([reply.status, reply.body.error.code], [409, 'look_unavailable']);
  assert.match(reply.body.error.message, /not checked/);
});

test('a line with no look yet and no look in the body: 409 telling him to pick one', async () => {
  const f = setup();
  const reply = await f.remake('s1');
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error.code, 'no_look');
  assert.ok(reply.body.error.hint.length > 10);
});

test('a shot that is already queued, running or paused: 409 shot_job_exists with its job id; another line or look is fine', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  const first = await f.remake('s1');
  for (const status of ['queued', 'running', 'paused']) {
    f.db.run("UPDATE jobs SET status = ? WHERE id = ?", status, first.body.data.job.id);
    const again = await f.remake('s1');
    assert.deepEqual([again.status, again.body.error.code], [409, 'shot_job_exists'], status);
    assert.equal(again.body.error.details.jobId, first.body.data.job.id);
  }
  f.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", first.body.data.job.id);
  assert.equal((await f.remake('s1')).status, 202, 'after it failed, it can be made again');
  f.setLook('s2', 'screen');
  assert.equal((await f.remake('s2')).status, 202);
});

test('three shots of this video waiting: the fourth is refused with shot_queue_full; another video\'s jobs and finished jobs do not count', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  shotJob(f.db, { contentId: 'cnt_other', lineId: 'a', look: 'screen', textHash: 'h', status: 'queued' });
  shotJob(f.db, { contentId: f.id, lineId: 'x0', look: 'screen', textHash: 'h', status: 'succeeded' });
  shotJob(f.db, { contentId: f.id, lineId: 'x1', look: 'screen', textHash: 'h', status: 'queued' });
  shotJob(f.db, { contentId: f.id, lineId: 'x2', look: 'screen', textHash: 'h', status: 'running' });
  assert.equal(WAITING_PER_VIDEO, 3);
  const ok = await f.remake('s1');
  assert.equal(ok.status, 202, 'two waiting + this one is the third');
  f.setLook('s2', 'screen');
  const full = await f.remake('s2');
  assert.deepEqual([full.status, full.body.error.code], [409, 'shot_queue_full']);
  assert.ok(full.body.error.message.length > 10 && full.body.error.hint.length > 10);
});

test('the tenth remake of this version is the last: the next is refused with remake_cap; an older version does not count', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  for (let i = 0; i < REMAKES_PER_VIDEO - 1; i += 1) shotJob(f.db, { contentId: f.id, lineId: `y${i}`, look: 'screen', textHash: 'h', status: 'succeeded', versionId: f.version.id });
  for (let i = 0; i < 5; i += 1) shotJob(f.db, { contentId: f.id, lineId: `z${i}`, look: 'screen', textHash: 'h', status: 'succeeded', versionId: 'ver_older' });
  assert.equal((await f.remake('s1')).status, 202, 'the tenth');
  f.db.run("UPDATE jobs SET status = 'succeeded' WHERE status = 'queued'");
  const capped = await f.remake('s1');
  assert.deepEqual([capped.status, capped.body.error.code], [409, 'remake_cap']);
  assert.match(capped.body.error.message, new RegExp(`${REMAKES_PER_VIDEO} shots`));
  assert.ok(capped.body.error.hint.length > 10);
  assert.equal(JSON.stringify(capped.body.error).includes('Settings'), false, 'there is no limit to raise in Settings');
});

test('the checks run in order: the laptop, the video, the line, the look, then a job already there, then the queue, then the cap', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  for (let i = 0; i < WAITING_PER_VIDEO; i += 1) shotJob(f.db, { contentId: f.id, lineId: `x${i}`, look: 'screen', textHash: 'h', status: 'queued' });
  for (let i = 0; i < REMAKES_PER_VIDEO; i += 1) shotJob(f.db, { contentId: f.id, lineId: `y${i}`, look: 'screen', textHash: 'h', status: 'succeeded', versionId: f.version.id });
  assert.equal((await f.remake('s1', { look: '3d' })).body.error.code, 'look_unavailable');
  assert.equal((await f.remake('s1')).body.error.code, 'shot_queue_full');
  f.db.run("UPDATE jobs SET status = 'succeeded' WHERE status = 'queued'");
  assert.equal((await f.remake('s1')).body.error.code, 'remake_cap');
  shotJob(f.db, { contentId: f.id, lineId: 's1', look: 'screen', textHash: 'h', status: 'paused', versionId: f.version.id });
  assert.equal((await f.remake('s1')).body.error.code, 'shot_job_exists');
  assert.equal((await f.remake('s1', { look: 'banana' })).status, 422);
});

// ---- who may ask, and what may be asked ----

test('the phone is refused before anything else (laptop only), and phone.js blocks the route', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  const reply = await f.remake('s1', {}, { phone: true });
  assert.deepEqual([reply.status, reply.body.error.code], [403, 'laptop_only']);
  const unknown = await call(f.router, 'POST', '/api/content/cnt_nope/shots/s1/remake', {}, { phone: true });
  assert.equal(unknown.status, 403, 'before the video is looked up');
  assert.deepEqual(f.jobs(), []);
  assert.equal(phoneBlocked('POST', `/api/content/${f.id}/shots/s1/remake`), true);
  assert.equal(phoneBlocked('GET', `/api/content/${f.id}/shots/s1/preview?look=screen`), false, 'the phone may look at a picture');
});

test('an unknown video is 404, an unknown line is 404, ids of the wrong shape are 422, nothing is queued', async () => {
  const f = setup();
  assert.equal((await call(f.router, 'POST', '/api/content/cnt_nope/shots/s1/remake', {})).status, 404);
  assert.equal((await f.remake('s99', { look: 'screen' })).status, 404);
  assert.equal((await call(f.router, 'POST', `/api/content/bad%20id/shots/s1/remake`, {})).status, 422);
  assert.equal((await call(f.router, 'POST', `/api/content/${f.id}/shots/bad%20line/remake`, {})).status, 422);
  assert.equal((await call(f.router, 'POST', `/api/content/${f.id}/shots/${'a'.repeat(81)}/remake`, {})).status, 422);
  assert.deepEqual(f.jobs(), []);
});

test('the body is strict: an extra key, a look that is not in the catalog, or something that is not an object is refused', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  for (const bad of [{ look: 'banana' }, { look: 3 }, { look: 'screen', extra: 1 }, { jobId: 'x' }, [], { look: null }]) {
    const reply = await f.remake('s1', bad, { raw: true });
    assert.equal(reply.status, 422, JSON.stringify(bad));
    assert.equal(reply.body.ok, false);
  }
  assert.equal((await call(f.router, 'POST', `/api/content/${f.id}/shots/s1/remake`, '{not json')).status, 400);
  assert.deepEqual(f.jobs(), []);
});

test('a video from his recording, and a video with no script, cannot be made shot by shot: 409', async () => {
  const rec = recordingVideo();
  const router = createRouter();
  const ctx = { db: rec.db, getSettings: () => rec.settings, secrets: null, log: quiet };
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS }));
  const a = await call(router, 'POST', `/api/content/${rec.id}/shots/s1/remake`, { versionId: currentVersion(rec.db, rec.id)?.id });
  assert.equal(a.status, 409);
  const item = createContentItem(rec.db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const b = await call(router, 'POST', `/api/content/${item.id}/shots/s1/remake`, {});
  assert.equal(b.status, 409);
});

test('errors carry no absolute path and no stack', async () => {
  const f = setup({ checks: DISK_BLOCKED });
  f.setLook('s1', 'screen');
  const reply = await f.remake('s1');
  assert.equal(/[A-Za-z]:\\|\/Users\/|\bat .*\(.*:\d+:\d+\)/.test(JSON.stringify(reply.body)), false);
});

// ---- the preview picture ----

async function serve(f, fn) {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const route = f.router.match(req.method, u.pathname);
    req.viaPhone = req.headers['x-phone'] === '1';
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      fail(res, err);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}/api/content/${f.id}/shots`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const keep = (f, over = {}) => savePreview({ root: previewsRoot(), contentId: f.id, versionId: f.version.id, lineId: 's1', look: 'screen', from: (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shotapi-'));
  made.push(dir);
  const file = path.join(dir, 'p.bin');
  fs.writeFileSync(file, JPEG);
  return file;
})(), ...over });

test('the preview of a made shot is the picture, with the right type; the phone may read it', async () => {
  const f = setup();
  keep(f);
  await serve(f, async (base) => {
    const res = await fetch(`${base}/s1/preview?look=screen`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(JPEG));
    const phone = await fetch(`${base}/s1/preview?look=screen`, { headers: { 'x-phone': '1' } });
    assert.equal(phone.status, 200);
  });
});

test('no preview: 404 saying so, for a shot not made, another look, another line', async () => {
  const f = setup();
  keep(f);
  await serve(f, async (base) => {
    for (const q of ['/s1/preview?look=text', '/s2/preview?look=screen', '/s1/preview?look=3d']) {
      const res = await fetch(`${base}${q}`);
      assert.equal(res.status, 404, q);
      const body = await res.json();
      assert.deepEqual([body.ok, body.error.code], [false, 'not_found']);
      assert.equal(/[A-Za-z]:\\|\/Users\//.test(JSON.stringify(body)), false);
    }
  });
});

test('a picture made for an older version of the script is not served', async () => {
  const f = setup();
  keep(f);
  addVersion(f.db, f.id, f.pkg, { createdBy: 'test' });
  await serve(f, async (base) => assert.equal((await fetch(`${base}/s1/preview?look=screen`)).status, 404));
});

test('the look in the address must be one of the catalog: anything else is 422 and nothing is read', async () => {
  const f = setup();
  keep(f);
  await serve(f, async (base) => {
    for (const q of ['/s1/preview', '/s1/preview?look=', '/s1/preview?look=banana', '/s1/preview?look=../../x', '/s1/preview?look=screen/../..', '/bad%20line/preview?look=screen', `/${'a'.repeat(81)}/preview?look=screen`]) {
      const res = await fetch(`${base}${q}`);
      assert.equal(res.status, 422, q);
    }
  });
});

test('a file in the folder that is not a picture is not served', async () => {
  const f = setup();
  const saved = keep(f);
  const file = path.join(previewsRoot(), f.id, f.version.id, saved.name);
  fs.writeFileSync(file, '<html><script>alert(1)</script></html>');
  await serve(f, async (base) => assert.equal((await fetch(`${base}/s1/preview?look=screen`)).status, 404));
});

test('an unknown video has no preview (404), and a video with no script has none either', async () => {
  const f = setup();
  await serve(f, async (base) => {
    assert.equal((await fetch(base.replace(f.id, 'cnt_nope') + '/s1/preview?look=screen')).status, 404);
  });
});

// ---- the contract with the screen ----

test('what the make read says about a made shot is what the front accepts, and its address opens the picture', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  keep(f);
  shotJob(f.db, { contentId: f.id, lineId: 's1', look: 'screen', textHash: lineHash(f.pkg.scenes[0].narration), status: 'succeeded', versionId: f.version.id, seconds: 6.5 });
  const read = await call(f.router, 'GET', `/api/content/${f.id}/make`);
  const state = fromMake(read.body.data, { estimates: null, preflight: null });
  const shot = state.shots.find((s) => s.lineId === 's1');
  assert.deepEqual([shot.state, shot.progress, shot.error, shot.seconds], ['ready', null, null, 6.5]);
  assert.equal(shot.previewUrl, `/api/content/${f.id}/shots/s1/preview?look=screen`, 'the front keeps exactly this address');
  await serve(f, async (base) => {
    const res = await fetch(base.replace(`/api/content/${f.id}/shots`, '') + shot.previewUrl);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
  });
});

test('a failed shot reaches the front as { message, fix } and its look is still the line\'s own', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  shotJob(f.db, { contentId: f.id, lineId: 's1', look: 'screen', textHash: lineHash(f.pkg.scenes[0].narration), status: 'failed', versionId: f.version.id, error: 'The page could not be captured: the page took too long to load.' });
  const read = await call(f.router, 'GET', `/api/content/${f.id}/make`);
  const state = fromMake(read.body.data, { estimates: null, preflight: null });
  const shot = state.shots.find((s) => s.lineId === 's1');
  assert.equal(shot.state, 'failed');
  assert.equal(shot.error.message, 'The page could not be captured: the page took too long to load.');
  assert.ok(shot.error.fix.length > 5);
  assert.equal(state.lines.find((l) => l.lineId === 's1').look, 'screen');
});

// ---- a shot is ready only while its picture can be opened (review round) ----

const readShot = async (f, lineId = 's1') => {
  const read = await call(f.router, 'GET', `/api/content/${f.id}/make`);
  return read.body.data.shots.find((s) => s.lineId === lineId);
};
const madeShot = (f, over = {}) => shotJob(f.db, { contentId: f.id, lineId: 's1', look: 'screen', textHash: lineHash(f.pkg.scenes[0].narration), status: 'succeeded', versionId: f.version.id, ...over });

test('a made shot is ready while its picture is there; a new version of the script (another line edited) makes it "none", never ready with a dead address', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  keep(f);
  madeShot(f);
  assert.equal((await readShot(f)).state, 'ready');
  addVersion(f.db, f.id, { ...f.pkg, scenes: f.pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} Aur ek baat.` } : s)) }, { createdBy: 'test' });
  const after = await readShot(f);
  assert.deepEqual([after.state, after.previewUrl, after.error], ['none', null, null], 'the words of line 1 did not change, but its picture belongs to the older script');
  await serve(f, async (base) => assert.equal((await fetch(`${base}/s1/preview?look=screen`)).status, 404, 'and the address is dead indeed'));
});

test('a ready job whose picture was removed or trimmed is "gone" with a plain reason and fix, not ready', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  const saved = keep(f);
  madeShot(f);
  fs.rmSync(path.join(previewsRoot(), f.id, f.version.id, saved.name));
  const shot = await readShot(f);
  assert.equal(shot.state, 'gone');
  assert.equal(shot.previewUrl, null);
  assert.ok(shot.error.message.length > 10 && shot.error.fix.length > 10);
  assert.equal(/[A-Za-z]:\\|\/Users\//.test(JSON.stringify(shot)), false);
});

test('a job that waited while the script got a new version fails as obsolete, but the unchanged line does not show "failed"', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  madeShot(f, { status: 'failed', error: 'The script changed while this shot waited.' });
  assert.equal((await readShot(f)).state, 'failed', 'while it is the same version it is the shot\'s own failure');
  addVersion(f.db, f.id, f.pkg, { createdBy: 'test' });
  const after = await readShot(f);
  assert.deepEqual([after.state, after.error], ['none', null]);
});

test('a job queued or running for an older version holds no place on its line either', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  madeShot(f, { status: 'queued' });
  addVersion(f.db, f.id, f.pkg, { createdBy: 'test' });
  const shot = await readShot(f);
  assert.deepEqual([shot.state, shot.position], ['none', null]);
});

test('a job that was cancelled after it started still counts as a remake, so remake and cancel cannot go on for ever; one cancelled before it started does not', async () => {
  const f = setup();
  f.setLook('s1', 'screen');
  for (let i = 0; i < REMAKES_PER_VIDEO - 1; i += 1) shotJob(f.db, { contentId: f.id, lineId: `y${i}`, look: 'screen', textHash: 'h', status: 'cancelled', versionId: f.version.id });
  for (let i = 0; i < 5; i += 1) {
    const id = shotJob(f.db, { contentId: f.id, lineId: `q${i}`, look: 'screen', textHash: 'h', status: 'queued', versionId: f.version.id });
    f.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", id);
  }
  const tenth = await f.remake('s1');
  assert.equal(tenth.status, 202, 'nine that started + five that never did: the tenth is still allowed');
  f.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", tenth.body.data.job.id);
  f.db.run("UPDATE jobs SET started_at = ? WHERE id = ?", new Date().toISOString(), tenth.body.data.job.id);
  const capped = await f.remake('s1');
  assert.deepEqual([capped.status, capped.body.error.code], [409, 'remake_cap']);
});

// ---- a heavy look: 3D (D7 round 2) ----
// A 3D shot is an engine.reels preview job whose spec folder is _shots/<video>/<line>. It counts toward the same caps as a shot.render job.

/** The same video with 3D switched on and an empty reels folder (the route reads the folder from ASM_REELS_PROJECTS_ROOT). */
function setup3d(t, opts = {}) {
  const f = setup({ engine: true, ...opts });
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'remake-3d-'));
  const root = path.join(base, 'reels');
  fs.mkdirSync(root);
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = root;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const engineJobs = () => f.db.all("SELECT * FROM jobs WHERE type = 'engine.reels' ORDER BY created_at, rowid");
  /** A 3D preview job of THIS video for a line, as the adapter queues it (made by hand so the engine queue limit is not in the way). */
  const threeJob = (lineId, status = 'queued', at = new Date().toISOString()) => {
    const dir = path.join(root, '_shots', f.id, lineId);
    const job = enqueue(f.db, { type: 'engine.reels', payload: { projectDir: dir, specFile: path.join(dir, 'a1b2c3d4e5f60718.spec.json'), mode: 'preview', contentId: f.id }, maxAttempts: 6, priority: 1 });
    f.db.run('UPDATE jobs SET status = ?, created_at = ?, started_at = ? WHERE id = ?', status, at, status === 'queued' ? null : at, job.id);
    return job.id;
  };
  return { ...f, root, engineJobs, threeJob };
}

test('remake of a 3D shot: 202 { shot, job }, one engine.reels preview job, no shot.render job, and no version', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  const versions = f.versions();
  const reply = await f.remake('s1');
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual(reply.body.data.shot, { lineId: 's1', look: '3d', state: 'queued', position: 1, ahead: [] });
  const [row] = f.engineJobs();
  assert.equal(reply.body.data.job.id, row.id);
  assert.equal(JSON.parse(row.payload_json).mode, 'preview');
  assert.equal(f.jobs().length, 0);
  assert.equal(f.versions(), versions);
});

test('a 3D shot of a line over 15 s of script pace is refused with 422 and no job, and the Make answer flags that line long3d', async (t) => {
  const longFirst = (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: Array.from({ length: 75 }, () => 'word').join(' ') } : s)) });
  const f = setup3d(t, { mutate: longFirst });
  const view = looksView(f.ctx, f.id, { canWrite: true });
  assert.equal(tooLongFor3d(secondsOf(view, 0)), true, `the pinned line is ${secondsOf(view, 0)} s of script pace`);
  assert.equal(tooLongFor3d(secondsOf(view, 1)), false);
  f.setLook('s1', '3d');
  const versions = f.versions();
  const reply = await f.remake('s1');
  assert.equal(reply.status, 422, JSON.stringify(reply.body));
  assert.equal(reply.body.error.code, 'validation_failed');
  assert.match(reply.body.error.message, /too long for a 3D shot/);
  assert.equal(f.engineJobs().length, 0);
  assert.equal(f.jobs().length, 0);
  assert.equal(f.versions(), versions);
  const read = await call(f.router, 'GET', `/api/content/${f.id}/make`);
  assert.deepEqual(read.body.data.lines.map((l) => l.long3d), read.body.data.lines.map((_, i) => i === 0));
});

test('the engine queue is full: the remake answers 200 with state "wait", the plain message and fix, and writes no job', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  for (let i = 0; i < 3; i += 1) enqueue(f.db, { type: 'engine.reels', payload: { projectDir: `p${i}`, specFile: `s${i}`, mode: 'preview', contentId: 'cnt_other' } });
  const reply = await f.remake('s1');
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual(reply.body.data.shot, { lineId: 's1', look: '3d', state: 'wait', position: null, ahead: [] });
  assert.equal(reply.body.data.job, null);
  assert.match(reply.body.data.wait.message, /3 reel jobs are already waiting or running/);
  assert.ok(reply.body.data.wait.fix.length > 5);
  assert.doesNotMatch(JSON.stringify(reply.body), /[A-Za-z]:\\|\/Users\//);
  assert.equal(f.engineJobs().length, 3, 'nothing was queued');
  assert.equal(f.jobs().length, 0);
});

test('3D preview jobs of this video wait in the same queue as shot jobs: the fourth is refused with shot_queue_full', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  for (let i = 0; i < WAITING_PER_VIDEO; i += 1) f.threeJob(`x${i}`);
  const full = await f.remake('s1');
  assert.deepEqual([full.status, full.body.error.code], [409, 'shot_queue_full']);
  assert.match(full.body.error.message, new RegExp(`${WAITING_PER_VIDEO} shots of this video are waiting already`));
  assert.equal(f.engineJobs().length, WAITING_PER_VIDEO);
});

test('waiting shots of both kinds are added up, and another video\'s 3D jobs are not counted', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  f.threeJob('x0');
  shotJob(f.db, { contentId: f.id, lineId: 'x1', look: 'screen', textHash: 'h', status: 'queued' });
  assert.equal((await f.remake('s1')).status, 202, 'two waiting + this one is the third');
  f.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", f.engineJobs().at(-1).id);
  f.db.run("UPDATE jobs SET created_at = '2000-01-01T00:00:00.000Z' WHERE status = 'succeeded'");
  enqueue(f.db, { type: 'engine.reels', payload: { projectDir: path.join(f.root, '_shots', 'cnt_other', 'x9'), specFile: 'y', mode: 'preview', contentId: 'cnt_other' } });
  f.db.run("UPDATE jobs SET status = 'succeeded' WHERE status = 'queued' AND type = 'engine.reels' AND json_extract(payload_json, '$.contentId') = ?", f.id);
  assert.equal((await f.remake('s1')).status, 202, 'a job of another video does not fill this video\'s queue');
});

test('a 3D shot already being made for this line is refused with shot_job_exists, before the queue and the cap', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  const first = await f.remake('s1');
  assert.equal(first.status, 202);
  const again = await f.remake('s1');
  assert.deepEqual([again.status, again.body.error.code], [409, 'shot_job_exists']);
  assert.equal(f.engineJobs().length, 1);
});

test('3D previews count toward the remake cap of this version; those made before this version of the script do not', async (t) => {
  const f = setup3d(t);
  f.setLook('s1', '3d');
  for (let i = 0; i < 5; i += 1) f.threeJob(`z${i}`, 'succeeded', '2000-01-01T00:00:00.000Z');
  for (let i = 0; i < REMAKES_PER_VIDEO - 1; i += 1) f.threeJob(`y${i}`, 'succeeded');
  assert.equal((await f.remake('s1')).status, 202, 'the tenth');
  f.db.run("UPDATE jobs SET status = 'succeeded' WHERE status = 'queued'");
  const capped = await f.remake('s1');
  assert.deepEqual([capped.status, capped.body.error.code], [409, 'remake_cap']);
  assert.match(capped.body.error.message, new RegExp(`${REMAKES_PER_VIDEO} shots`));
});
