// P1D D8: POST /api/content/:id/looks/apply (src/web/api-looks-make.js, src/looks/apply-service.js): "Next: Check".
// Rules: laptop only; the checks run in a fixed order (stale revs, a shot job active, a shot not made, a look that cannot go in, an OK
// to take back) and a refusal writes nothing; a good call makes exactly ONE version and queues the render; the OK is taken back only
// with `confirm: true`. The page capture is a fake that writes a small real picture: no browser, no network, no render.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { phoneBlocked } from '../src/web/phone.js';
import { paths } from '../src/config.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { SHOT_ADAPTERS, VIDEO_LOOKS } from '../src/looks/availability.js';
import { shotStatus, startShot } from '../src/looks/shot-render.js';
import { shotRenderJob } from '../src/jobs/shot-render-job.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { validatePackage } from '../src/content/package-schema.js';
import { quiet } from './p1b-fixtures.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { FACE, OK_CHECKS, SIGNAL_DEPS, approvalState, approveAndSchedule, shotJob } from './looks-make-helpers.js';

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. The tip was flagged as spam by the police system. Anthropic told police on October 8, more than two months later.';
const POLICE = 'Police said they were told on 7 October 2026. The form asks for a description of the incident.';
const EVIDENCE = [
  { id: 'ev1', url: 'https://example.com/report', publisher: 'Anthropic report', title: 'Agent incident report', excerpt: REPORT },
  { id: 'ev2', url: 'https://example.com/police', publisher: 'Philadelphia police', title: 'Police statement', excerpt: POLICE },
];
const POINTS = [
  ['hook', 'hook', 'Claude ne police ko ek fake tip bhej di, aur kisi ko pata nahi chala.', []],
  ['ctx', 'context', 'July 18 ko ek automated test mein Claude ne police website pe tip submit kar di, aur wo spam mein chali gayi.', ['c1']],
  ['opinion', 'takeaway', 'Claude ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya bilkul nahi karna, warna wo apni marzi chalayega.', []],
];
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 9)]);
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

function setup({ presenter = FACE, points = POINTS, extra = {} } = {}) {
  const db = freshDb('looks-apply');
  const settings = settingsFor(db);
  for (const e of EVIDENCE) db.run('INSERT INTO evidence (id, url, publisher, title, summary, excerpt, retrieved_at) VALUES (?, ?, ?, ?, NULL, ?, ?)', e.id, e.url, e.publisher, e.title, e.excerpt, nowIso());
  const item = createContentItem(db, { title: 'Claude fake tip', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const visuals = base.scenes.map((s) => s.visual).filter((v) => v.type !== 'media');
  const pkg = {
    ...base, presenter, ...extra,
    scenes: points.map(([id, role, narration, claimIds], i) => ({ id, role, narration, claimIds, visual: visuals[i % visuals.length] })),
    sources: EVIDENCE.map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: e.title, publishedAt: null, retrievedAt: nowIso(), evidenceId: e.id, verifiedAt: null })),
    claims: [{ id: 'c1', text: 'On July 18 Claude submitted a tip to a police website', type: 'confirmed_fact', sourceIds: ['s1'] }],
  };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-apply-'));
  made.push(dir);
  const id = item.id;
  const f = { db, settings, item, id, version, pkg, router, dir };
  const api = {
    ...f,
    setLook: (lineId, look) => {
      const scene = pkg.scenes.find((s) => s.id === lineId);
      const rev = listRows(db, id).find((r) => r.line_id === lineId || r.lineId === lineId)?.rev ?? 0;
      return applyPlan(db, { contentId: id, versionId: version.id, entries: [{ lineId, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev }], source: 'owner', actor: 'owner', replaceOwner: true });
    },
    revs: async () => Object.fromEntries((await call(router, 'GET', `/api/content/${id}/make`)).body.data.lines.map((l) => [l.lineId, l.rev])),
    // The page sends the version it showed together with the revs it showed; here the "page" has just loaded both (so a test that makes
    // a new version in between and then applies again is a reloaded page). { raw: true } sends the body exactly as given.
    apply: async (body, o) => {
      const sent = body === undefined ? { revs: await api.revs() } : body;
      const withVersion = !o?.raw && sent && typeof sent === 'object' && !Array.isArray(sent) && 'revs' in sent && !('versionId' in sent);
      return call(router, 'POST', `/api/content/${id}/looks/apply`, withVersion ? { ...sent, versionId: currentVersion(db, id).id } : sent, o);
    },
    versions: () => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n,
    renders: () => db.all("SELECT * FROM jobs WHERE type = 'content.render' ORDER BY created_at, rowid"),
    makeScreenReady: (lineId = 'ctx', versionId, opts) => makeScreenReady(f, lineId, versionId, opts),
  };
  return api;
}

/** Real screen made for a line: the job ran with a fake capture (page_still asset + preview file) and left its job row. */
async function makeScreenReady(f, lineId, versionId = f.version.id, { fresh = false } = {}) {
  const scene = f.pkg.scenes.find((s) => s.id === lineId);
  const capture = async ({ url, contentId }) => {
    const words = REPORT.split(' ').map((t, i) => [t, 10 + (i % 8) * 60, 20 + Math.floor(i / 8) * 30, 55, 22, 0]);
    const meta = { url, finalUrl: url, title: 'Page', capturedAt: nowIso(), css: { w: 500, h: 400 }, scale: 2, y0: 0, docHeight: 800, words, blocks: [[0, 0, 500, 400]], images: [], fields: [], buttons: [], pii: [], truncated: false };
    const assetId = newId('ast');
    const file = path.join(f.dir, `${assetId}.png`);
    fs.writeFileSync(file, JPEG);
    f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'page.png', 'x', 'web_capture', 'quoted', '[]', ?, ?, ?)", assetId, file, contentId, nowIso(), JSON.stringify(meta));
    return f.db.get('SELECT * FROM assets WHERE id = ?', assetId);
  };
  const textHash = lineHash(scene.narration);
  const result = await shotRenderJob({ db: f.db, settings: f.settings, payload: { contentId: f.id, versionId, lineId, look: 'screen', textHash, ...(fresh ? { fresh: true } : {}) }, log: () => {} }, { capture });
  const jobId = shotJob(f.db, { contentId: f.id, lineId, look: 'screen', textHash, status: 'succeeded', versionId });
  f.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify(result), jobId); // what the real job keeps (the asset it used)
  return f.db.get("SELECT id FROM assets WHERE kind = 'page_still' AND content_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", f.id).id;
}

/** A video where every line is ready: hook = face, ctx = Real screen (made), opinion = Text card. */
async function readyVideo(opts) {
  const f = setup(opts);
  f.setLook('hook', 'face');
  f.setLook('ctx', 'screen');
  f.setLook('opinion', 'text');
  f.pageId = await f.makeScreenReady('ctx');
  return f;
}
const refused = async (f, body, status, pattern, o) => {
  const before = approvalState(f.db, f.id);
  const reply = await f.apply(body, o);
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.body.ok, false);
  if (pattern) assert.match(reply.body.error.message, pattern);
  assert.equal(approvalState(f.db, f.id), before, 'a refusal writes nothing');
  return reply.body.error;
};

test('a video with every shot ready: 202 { versionId, job }, exactly one new version, one content.render job', async () => {
  const f = await readyVideo();
  const versions = f.versions();
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['job', 'versionId']);
  assert.equal(f.versions(), versions + 1);
  const now = currentVersion(f.db, f.id);
  assert.equal(reply.body.data.versionId, now.id);
  const [job] = f.renders();
  assert.equal(reply.body.data.job.id, job.id);
  assert.equal(job.idempotency_key, `render:${now.id}`);
  assert.equal(JSON.parse(job.payload_json).contentId, f.id);
  assert.equal(f.renders().length, 1);
});

test('an AI-voice video whose plan is not approved: the answer has no job and says what it waits for (the screen must not say it is being made)', async () => {
  const f = setup({ presenter: { mode: 'none', assetId: null }, extra: { voice: { engine: 'kokoro' }, fullAi: { voiceEngine: 'kokoro', aiClipsEngine: null, startedAt: nowIso() } } });
  for (const id of ['hook', 'ctx', 'opinion']) f.setLook(id, 'text');
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(reply.body.data.job, null);
  assert.equal(reply.body.data.waitingFor, 'your OK on the picture plan');
  assert.equal(f.renders().length, 0);
});

test('the new version holds the looks: face has no b-roll, Real screen points at the CAPTURED page, Text card is a big card', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const scenes = Object.fromEntries(currentVersion(f.db, f.id).package.scenes.map((s) => [s.id, s]));
  assert.equal(scenes.hook.broll, undefined);
  assert.equal(scenes.ctx.broll.kind, 'page');
  assert.equal(scenes.ctx.broll.assetId, f.pageId, 'the capture of the page, not the preview copy');
  assert.equal(f.db.get('SELECT kind FROM assets WHERE id = ?', scenes.ctx.broll.assetId).kind, 'page_still');
  assert.equal(scenes.opinion.broll.kind, 'motion');
  assert.equal(scenes.opinion.broll.motion.type, 'big');
  assert.ok(validatePackage(currentVersion(f.db, f.id).package).ok);
});

test('the looks stay as they were and no shot job is made (only the render)', async () => {
  const f = await readyVideo();
  const rows = JSON.stringify(listRows(f.db, f.id));
  const shotJobs = () => f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n;
  const before = shotJobs();
  assert.equal((await f.apply()).status, 202);
  assert.equal(JSON.stringify(listRows(f.db, f.id)), rows);
  assert.equal(shotJobs(), before);
});

test('laptop only: from the phone it is 403, and the phone rule blocks the route as well', async () => {
  const f = await readyVideo();
  assert.equal(phoneBlocked('POST', `/api/content/${f.id}/looks/apply`), true);
  const error = await refused(f, { revs: await f.revs() }, 403, undefined, { phone: true });
  assert.equal(error.code, 'laptop_only');
});

test('the body is strict: revs are needed, no other key, confirm is true or false, the revs are whole numbers', async () => {
  const f = await readyVideo();
  const revs = await f.revs();
  for (const body of [{}, { revs, extra: 1 }, { revs, confirm: 'yes' }, { revs: { hook: 'x' } }, { revs: [1] }, { revs: { hook: -1 } }]) {
    await refused(f, body, 422, undefined, { raw: true });
  }
  assert.equal((await f.apply({ revs, confirm: false })).status, 202);
});

test('stale revs: a line that changed in another window is a 409 with the same words as Mix', async () => {
  const f = await readyVideo();
  const revs = await f.revs();
  f.setLook('opinion', 'face');
  const error = await refused(f, { revs }, 409, /changed in another window/);
  assert.equal(error.message, 'The looks changed in another window. Reload.');
});

test('a shot job still waiting or running is a 409 that names its shot', async () => {
  const f = await readyVideo();
  const hash = lineHash(f.pkg.scenes[1].narration);
  shotJob(f.db, { contentId: f.id, lineId: 'ctx', look: 'screen', textHash: hash, status: 'running' });
  await refused(f, { revs: await f.revs() }, 409, /Shot 2 is still being made/);
});

test('the checks run in order: stale revs first, then an active job, then a shot not made', async () => {
  const f = await readyVideo();
  f.setLook('opinion', 'screen'); // not made: no picture for it
  const staleRevs = { hook: 0, ctx: 0, opinion: 0 };
  assert.match((await refused(f, { revs: staleRevs }, 409)).message, /changed in another window/);
  const waiting = shotJob(f.db, { contentId: f.id, lineId: 'hook', look: 'face', textHash: lineHash(f.pkg.scenes[0].narration), status: 'queued' });
  assert.match((await refused(f, { revs: await f.revs() }, 409)).message, /Shot 1 is still being made/);
  f.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", waiting);
  assert.equal((await refused(f, { revs: await f.revs() }, 409)).message, 'Shot 3 is not made yet.');
});

test('shots not made yet are listed by number; a line with no look counts as not made', async () => {
  const f = setup();
  f.setLook('hook', 'face');
  f.setLook('ctx', 'screen'); // no picture yet
  // 'opinion' has no look at all
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shots 2 and 3 are not made yet\.$/);
  assert.equal(error.code, 'shots_not_made');
});

test('3D and Paper drawing are refused with a plain reason naming the shot; nothing is dropped', async () => {
  const f = await readyVideo();
  f.setLook('opinion', '3d');
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shot 3 uses 3D, which cannot go into the video yet\. Choose Your face, Text card, Real screen or AI clip for it\.$/);
  assert.equal(error.code, 'look_unsupported');
  f.setLook('opinion', 'riso');
  await refused(f, { revs: await f.revs() }, 409, /Shot 3 uses Paper drawing/);
});

test('AI clip can go into the video, but only once its clip is made: until then the shot is named as not made', async () => {
  const f = await readyVideo();
  f.setLook('opinion', 'clip');
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shot 3 is not made yet\.$/);
  assert.equal(error.code, 'shots_not_made');
});

test('Paper drawing has a shot maker now, and Next: Check still refuses it with its plain reason and writes nothing', async () => {
  assert.ok(SHOT_ADAPTERS.includes('riso') && !VIDEO_LOOKS.includes('riso'));
  const f = await readyVideo();
  f.setLook('opinion', 'riso');
  const versions = f.versions();
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shot 3 uses Paper drawing, which cannot go into the video yet\. Choose Your face, Text card, Real screen or AI clip for it\.$/);
  assert.equal(error.code, 'look_unsupported');
  assert.equal(f.versions(), versions);
  assert.equal(f.renders().length, 0, 'no render was queued');
});

test('3D has a shot maker (D7) but is not a look of the video: a 3D shot that is made and ready is still refused, nothing is dropped', async () => {
  assert.ok(SHOT_ADAPTERS.includes('3d'), '3D has a maker');
  assert.ok(!VIDEO_LOOKS.includes('3d'), 'a maker alone does not let Next: Check put 3D in');
  const f = await readyVideo();
  f.setLook('opinion', '3d');
  const shot = { contentId: f.id, versionId: f.version.id, lineId: 'opinion', look: '3d', textHash: lineHash(f.pkg.scenes.find((s) => s.id === 'opinion').narration) };
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = f.dir; // a 3D shot's jobs are found under the reels folder itself (three-d-jobs.js)
  try {
    const { job } = startShot({ db: f.db, settings: f.settings, reelsRoot: f.dir }, shot, { seconds: 6 });
    f.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
    assert.equal(shotStatus(f.db, shot).state, 'gone', 'the job is finished but has no preview file');
  } finally {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT; else process.env.ASM_REELS_PROJECTS_ROOT = before;
  }
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shot 3 uses 3D, which cannot go into the video yet\. Choose Your face, Text card, Real screen or AI clip for it\.$/);
  assert.equal(error.code, 'look_unsupported');
  assert.equal(f.versions(), 1, 'no version was added');
});

test('a shot not made comes before a look that cannot go in (the order of the checks)', async () => {
  const f = await readyVideo();
  f.setLook('ctx', '3d');
  f.setLook('opinion', 'screen'); // Real screen, not made (not on the opening point: a face-first video shows your face there, S12c)
  await refused(f, { revs: await f.revs() }, 409, /^Shot 3 is not made yet\.$/);
});

test('an approved video asks first: needs_confirm says the OK is taken back, and nothing changes', async () => {
  const f = await readyVideo();
  const version = currentVersion(f.db, f.id);
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, f.id);
  f.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_d8', ?, ?, 'h', 'approved', 'owner', ?)", f.id, version.id, nowIso());
  const error = await refused(f, { revs: await f.revs() }, 409, /needs a new OK/);
  assert.equal(error.code, 'needs_confirm');
  assert.doesNotMatch(error.message, /scheduled post/);
});

test('an approved and scheduled video: the warning also says the scheduled post will stop; confirm: true goes on and takes the OK back', async () => {
  const f = await readyVideo();
  const old = approveAndSchedule(f);
  const error = await refused(f, { revs: await f.revs() }, 409, /needs a new OK\. Your scheduled post will stop\./);
  assert.equal(error.code, 'needs_confirm');
  const versions = f.versions();
  const reply = await f.apply({ revs: await f.revs(), confirm: true });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(f.versions(), versions + 1, 'exactly one version');
  assert.equal(f.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', f.id).v, null);
  assert.ok(f.db.get('SELECT revoked_at FROM approvals WHERE content_id = ?', f.id).revoked_at);
  assert.equal(f.db.get("SELECT state FROM posts WHERE id = 'pst_d2'").state, 'cancelled');
  assert.notEqual(currentVersion(f.db, f.id).id, old.id);
});

test('a video that is not approved takes confirm: true without any warning (it is just not needed)', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply({ revs: await f.revs(), confirm: true })).status, 202);
});

test('a video from his recording is not made shot by shot: 409 not_make_video; an unknown video is 404', async () => {
  const r = recordingVideo();
  const router = createRouter();
  registerLooksMake(router, { db: r.db, getSettings: () => r.settings, secrets: { has: () => false }, log: quiet }, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  const reply = await call(router, 'POST', `/api/content/${r.id}/looks/apply`, { revs: {}, versionId: currentVersion(r.db, r.id)?.id });
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error.code, 'not_make_video');
  assert.equal((await call(router, 'POST', '/api/content/nope/looks/apply', { revs: {} })).status, 404);
});

test('when the render must wait for his recording the version is still made: job is null', async () => {
  const f = setup({ presenter: { mode: 'camera', assetId: null } });
  for (const lineId of ['hook', 'ctx', 'opinion']) f.setLook(lineId, 'text');
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(reply.body.data.versionId, currentVersion(f.db, f.id).id);
  assert.equal(reply.body.data.job, null);
  assert.equal(f.renders().length, 0);
  assert.match(f.db.get('SELECT state_reason FROM content_items WHERE id = ?', f.id).state_reason, /Waiting for your camera clip/);
});

test('a Real screen shot whose capture is gone from the video: 409 no_page_for_line, nothing is written', async () => {
  const f = await readyVideo();
  f.db.run("DELETE FROM assets WHERE kind = 'page_still'");
  const error = await refused(f, { revs: await f.revs() }, 409, /^Shot 2 has no captured page to show\.$/);
  assert.equal(error.code, 'no_page_for_line');
});

/** The service called directly, with the seam that runs after every outer check and before the transaction (the in-write re-check). */
async function direct(f, body, beforeWrite) {
  const ctx = { db: f.db, settings: f.settings, dataDir: paths.data, secrets: { has: () => false }, log: quiet };
  const revs = new Map(Object.entries(await f.revs()));
  const versionId = currentVersion(f.db, f.id).id; // read with the revs: what the screen showed
  return applyLooksToVideo(ctx, f.id, { revs, versionId, ...body }, { checks: OK_CHECKS, deps: SIGNAL_DEPS, beforeWrite });
}

test('a video that starts uploading after every outer check is refused inside the write: 409 ended, nothing written', async () => {
  const f = await readyVideo();
  const before = approvalState(f.db, f.id);
  let ran = 0;
  await assert.rejects(
    direct(f, {}, () => { ran += 1; f.db.run("UPDATE content_items SET state = 'uploading' WHERE id = ?", f.id); }),
    (err) => err.code === 'ended' && err.status === 409,
  );
  assert.equal(ran, 1, 'the seam ran between the outer checks and the write');
  f.db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", f.id);
  assert.equal(approvalState(f.db, f.id), before, 'nothing was written');
});

test('applying with no change writes nothing: no version, no render, no confirm, the OK and the post stay', async () => {
  const f = setup();
  for (const lineId of ['hook', 'ctx', 'opinion']) f.setLook(lineId, 'face'); // the scenes show his face already
  approveAndSchedule(f);
  const before = approvalState(f.db, f.id);
  const reply = await f.apply(); // no confirm, and none is asked for
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual(reply.body.data, { versionId: currentVersion(f.db, f.id).id, job: null });
  assert.equal(approvalState(f.db, f.id), before, 'no version, no job, the approval and the post are as they were');
  assert.equal(f.renders().length, 0);
});

for (const state of ['scheduled_remote', 'uploading', 'needs_reconciliation', 'processing_remote']) {
  test(`a post that is ${state}: refused before asking to confirm, with a plain reason`, async () => {
    const f = await readyVideo();
    approveAndSchedule(f);
    f.db.run("UPDATE posts SET state = ? WHERE id = 'pst_d2'", state);
    const error = await refused(f, { revs: await f.revs() }, 409);
    assert.equal(error.code, 'post_in_flight');
    assert.notEqual(error.code, 'needs_confirm');
    assert.match(error.message, state === 'scheduled_remote'
      ? /^This video is already scheduled on YouTube\. Unschedule it in YouTube Studio, then use Check platform on the Publishing page\.$/
      : /^This video is being posted to YouTube\. Wait for it to finish, then try again\.$/);
    const again = await refused(f, { revs: await f.revs(), confirm: true }, 409);
    assert.equal(again.code, 'post_in_flight', 'a confirm does not get past it');
  });
}

test('a post that goes to scheduled_remote after every outer check is refused inside the write: 409 post_in_flight, nothing written', async () => {
  const f = await readyVideo();
  approveAndSchedule(f);
  const before = approvalState(f.db, f.id);
  let ran = 0;
  await assert.rejects(
    direct(f, { confirm: true }, () => { ran += 1; f.db.run("UPDATE posts SET state = 'scheduled_remote' WHERE id = 'pst_d2'"); }),
    (err) => err.code === 'post_in_flight' && err.status === 409,
  );
  assert.equal(ran, 1, 'the seam ran between the outer checks and the write');
  f.db.run("UPDATE posts SET state = 'scheduled' WHERE id = 'pst_d2'");
  assert.equal(approvalState(f.db, f.id), before, 'nothing was written');
});

for (const [label, set] of [
  ['uploading', "UPDATE content_items SET state = 'uploading' WHERE id = ?"],
  ['published', "UPDATE content_items SET state = 'published' WHERE id = ?"],
  ['scheduled_remote', "UPDATE posts SET state = 'scheduled_remote' WHERE content_id = ?"],
]) {
  test(`nothing to change on a video that is ${label}: 202 with job null, no error`, async () => {
    const f = setup();
    for (const lineId of ['hook', 'ctx', 'opinion']) f.setLook(lineId, 'face'); // the scenes show his face already
    approveAndSchedule(f);
    f.db.run(set, f.id);
    const before = approvalState(f.db, f.id);
    const reply = await f.apply({ revs: await f.revs() });
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data, { versionId: currentVersion(f.db, f.id).id, job: null });
    assert.equal(approvalState(f.db, f.id), before, 'nothing was written');
  });
}

test('after one apply the screen shot is still in the video: changing another line to Your face needs no remake', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const first = currentVersion(f.db, f.id);
  f.setLook('opinion', 'face');
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(f.versions(), 3, 'one new version, no remake of the screen line');
  const now = currentVersion(f.db, f.id);
  assert.notEqual(now.id, first.id);
  assert.equal(now.package.scenes.find((s) => s.id === 'ctx').broll.assetId, f.pageId, 'the page is the one already in the video');
  assert.equal(now.package.scenes.find((s) => s.id === 'opinion').broll, undefined);
});

test('Make it again on a screen line whose page is already in the video: the new picture is put in (one new version, the new asset)', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const second = currentVersion(f.db, f.id);
  assert.equal(second.package.scenes.find((s) => s.id === 'ctx').broll.assetId, f.pageId);
  // The first capture is old and its picture file is gone, so Make it again captures the page again (renderScreen only copies the
  // page's own picture while that file is there): a new page_still and a ready shot for THIS version.
  f.db.run("UPDATE assets SET created_at = '2000-01-01T00:00:00.000Z' WHERE kind = 'page_still' AND content_id = ?", f.id);
  fs.rmSync(f.db.get('SELECT path FROM assets WHERE id = ?', f.pageId).path, { force: true });
  const again = await f.makeScreenReady('ctx', second.id);
  assert.notEqual(again, f.pageId, 'the capture was made again');
  const versions = f.versions();
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.ok(reply.body.data.job, 'a change is a new version with its render');
  assert.equal(f.versions(), versions + 1);
  const now = currentVersion(f.db, f.id);
  assert.notEqual(now.id, second.id);
  assert.equal(now.package.scenes.find((s) => s.id === 'ctx').broll.assetId, again, 'the new picture, not the old one');
  assert.ok(validatePackage(now.package).ok);
});

test('Make it again that gives the same page changes nothing: no new version', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const second = currentVersion(f.db, f.id);
  const same = await f.makeScreenReady('ctx', second.id); // the recent capture is used again: no new asset
  assert.equal(same, f.pageId);
  const versions = f.versions();
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(reply.body.data.job, null);
  assert.equal(f.versions(), versions);
});

/** A newer capture of the same page that no shot of this video used (as another line's remake or a storyboard rerun leaves). */
function unrelatedCapture(f, likeId) {
  const like = f.db.get('SELECT * FROM assets WHERE id = ?', likeId);
  const id = newId('ast');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'page.png', 'x', 'web_capture', 'quoted', '[]', ?, ?, ?)", id, like.path, f.id, new Date(Date.now() + 60_000).toISOString(), like.meta_json);
  return id;
}

test('a first-make shot copied the page that is in the video; a newer capture nobody used is on file: apply changes nothing', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const second = currentVersion(f.db, f.id);
  assert.equal(await f.makeScreenReady('ctx', second.id), f.pageId, 'the shot copied the page in the video');
  unrelatedCapture(f, f.pageId);
  const versions = f.versions();
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(reply.body.data.job, null, 'the picture he saw is the one in the video: no change, no new OK needed');
  assert.equal(f.versions(), versions);
});

test('the page its shot used is gone (row or file): 409 no_page_for_line naming the shot, never a newer capture he did not see', async () => {
  const f = await readyVideo();
  const newer = unrelatedCapture(f, f.pageId);
  const before = approvalState(f.db, f.id);
  // The file of the shot's page is gone: the row says where it was.
  const row = f.db.get('SELECT path FROM assets WHERE id = ?', f.pageId);
  f.db.run("UPDATE assets SET path = path || '.gone' WHERE id = ?", f.pageId);
  f.db.run("UPDATE assets SET path = ? WHERE id = ?", row.path, newer); // the newer one is fine on disk
  const noFile = await refused(f, { revs: await f.revs() }, 409);
  assert.equal(noFile.code, 'no_page_for_line');
  assert.deepEqual(noFile.details.shots, ['ctx']);
  // The row is gone.
  f.db.run("UPDATE assets SET path = ? WHERE id = ?", row.path, f.pageId);
  f.db.run('DELETE FROM assets WHERE id = ?', f.pageId);
  const noRow = await refused(f, { revs: await f.revs() }, 409);
  assert.equal(noRow.code, 'no_page_for_line');
  assert.equal(approvalState(f.db, f.id), before, 'nothing was written');
});

test('a line shows page A, was made again, its shot recorded page B and B is gone: 409 no_page_for_line (the video never differs from what he saw)', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const second = currentVersion(f.db, f.id);
  const b = await f.makeScreenReady('ctx', second.id, { fresh: true });
  assert.notEqual(b, f.pageId, 'a new capture');
  for (const gone of ['file', 'row']) {
    const row = f.db.get('SELECT path FROM assets WHERE id = ?', b);
    if (gone === 'file') f.db.run("UPDATE assets SET path = path || '.gone' WHERE id = ?", b);
    else { f.db.run("UPDATE assets SET path = ? WHERE id = ?", row.path, b); f.db.run('DELETE FROM assets WHERE id = ?', b); }
    const error = await refused(f, { revs: await f.revs() }, 409);
    assert.equal(error.code, 'no_page_for_line', gone);
    assert.deepEqual(error.details.shots, ['ctx'], gone);
  }
  assert.equal(currentVersion(f.db, f.id).id, second.id, 'still the version he saw');
});

test('a succeeded shot job for old words is not the shot: its asset is ignored (the same job the screen reads)', async () => {
  const f = await readyVideo();
  const stale = unrelatedCapture(f, f.pageId);
  const id = shotJob(f.db, { contentId: f.id, lineId: 'ctx', look: 'screen', textHash: 'f'.repeat(64), status: 'succeeded', at: Date.now() + 120_000 });
  f.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ look: 'screen', bytes: 9, assetId: stale }), id);
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(currentVersion(f.db, f.id).package.scenes.find((s) => s.id === 'ctx').broll.assetId, f.pageId, 'the page of the shot for these words');
});

test('a shot made before the job kept its asset (no asset on record) still finds the page the old way', async () => {
  const f = await readyVideo();
  f.db.run("UPDATE jobs SET result_json = '{\"seconds\":6}' WHERE type = 'shot.render'");
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(currentVersion(f.db, f.id).package.scenes.find((s) => s.id === 'ctx').broll.assetId, f.pageId);
});

test('two lines on the same page, both remade: each line gets the asset its own shot used, not the newest capture', async () => {
  const points = [POINTS[0], POINTS[1], ['ctx2', 'context', 'Phir se: July 18 ko ek automated test mein Claude ne police website pe tip submit kar di thi.', ['c1']], POINTS[2]];
  const f = setup({ points });
  f.setLook('hook', 'face');
  f.setLook('ctx', 'screen');
  f.setLook('ctx2', 'screen');
  f.setLook('opinion', 'text');
  const first = await f.makeScreenReady('ctx');
  const other = await f.makeScreenReady('ctx2', undefined, { fresh: true });
  assert.notEqual(other, first, 'two captures');
  f.db.run("UPDATE assets SET created_at = ? WHERE id = ?", new Date(Date.now() + 60_000).toISOString(), other);
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  const scenes = Object.fromEntries(currentVersion(f.db, f.id).package.scenes.map((s) => [s.id, s]));
  assert.equal(scenes.ctx.broll.assetId, first, 'the line shows the page its shot made');
  assert.equal(scenes.ctx2.broll.assetId, other);
});

test('GET make says which lines the video already shows with their look (inVideo), so the screen needs no remake', async () => {
  const f = await readyVideo();
  const lines = async () => Object.fromEntries((await call(f.router, 'GET', `/api/content/${f.id}/make`)).body.data.lines.map((l) => [l.lineId, l.inVideo]));
  assert.deepEqual(await lines(), { hook: true, ctx: false, opinion: false }, 'his face is already there; the page and the card are not');
  assert.equal((await f.apply()).status, 202);
  assert.deepEqual(await lines(), { hook: true, ctx: true, opinion: true });
  f.setLook('opinion', 'face');
  assert.deepEqual(await lines(), { hook: true, ctx: true, opinion: false });
});

test('after one apply, applying again with no change is 202 with job null (the screen line is not "not made")', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  const before = approvalState(f.db, f.id);
  const reply = await f.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(reply.body.data.job, null);
  assert.equal(approvalState(f.db, f.id), before);
});

test('a Real screen line that is not in the video and has no made shot is still "not made yet"', async () => {
  const f = await readyVideo();
  assert.equal((await f.apply()).status, 202);
  f.setLook('opinion', 'screen'); // not the opening point: a face-first video shows your face there (S12c)
  const error = await refused(f, { revs: await f.revs() }, 409);
  assert.equal(error.code, 'shots_not_made');
  assert.deepEqual(error.details.shots, [3]);
});

test('no_page_for_line names the lines in details.shots', async () => {
  const f = await readyVideo();
  f.db.run("DELETE FROM assets WHERE kind = 'page_still'");
  const error = await refused(f, { revs: await f.revs() }, 409);
  assert.deepEqual(error.details.shots, ['ctx']);
});

test('a video that is already posted is not changed: 409', async () => {
  const f = await readyVideo();
  f.db.run("UPDATE content_items SET state = 'published' WHERE id = ?", f.id);
  const error = await refused(f, { revs: await f.revs() }, 409);
  assert.equal(error.code, 'ended');
});
