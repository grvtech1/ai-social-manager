// P1D D5 round 2: the AI clip on the Make screen over HTTP (src/web/api-shots-make.js).
//   remake of a clip line takes the shot he wrote (`shot`), checked by cleanShot; a line with the shot written in the script needs none;
//   the make answer says `needsShot` for a clip line that has none; a locked video is refused in plain words; a ready clip is served
//   by GET /api/content/:id/clips/:assetId (the asset of THIS video, an ai_video, an MP4, inside the uploads folder).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { getClipRun } from '../src/cloud/ai-clips.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { phoneBlocked } from '../src/web/phone.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, clipRun, setupScript } from './looks-make-helpers.js';
import { REMAKES_PER_VIDEO } from '../src/looks/limits.js';

const clipsToken = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_main' };
const WRITTEN = 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step';
const MP4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(200, 1)]);

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = false;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

/** A scripted video; the lines in `written` carry the shot written with the script. */
function setup({ written = [], shows = [] } = {}) {
  const f = setupScript({
    mutate: (p) => ({
      ...p,
      scenes: p.scenes.map((s, i) => {
        const id = `s${i + 1}`;
        const withShot = written.includes(id) ? { ...s, aiPrompt: WRITTEN } : s;
        return shows.includes(id) ? { ...withShot, broll: { kind: 'ai', assetId: 'ast_shown', prompt: 'a robot' }, layout: 'split' } : withShot;
      }),
    }),
  });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: clipsToken, log: quiet };
  registerLooks(router, ctx);
  const shared = registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  registerShotsMake(router, ctx, shared);
  const id = f.item.id;
  const entry = (lineId, look) => {
    const scene = f.pkg.scenes.find((s) => s.id === lineId);
    return { lineId, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: listRows(f.db, id).find((r) => r.line_id === lineId || r.lineId === lineId)?.rev ?? 0 };
  };
  return {
    ...f, router, id,
    setLook: (lineId, look) => applyPlan(f.db, { contentId: id, versionId: f.version.id, entries: [entry(lineId, look)], source: 'owner', actor: 'owner', replaceOwner: true }),
    // The page sends the script version it shows (GET Make's versionId) with the body.
    remake: async (lineId, body = {}) => call(router, 'POST', `/api/content/${id}/shots/${lineId}/remake`, { versionId: (await call(router, 'GET', `/api/content/${id}/make`)).body.data.versionId, ...body }),
    make: async () => (await call(router, 'GET', `/api/content/${id}/make`)).body.data,
    runs: () => f.db.all('SELECT id FROM ai_clip_runs'),
  };
}

test('remake of a clip line sends the shot he wrote: a preview run with that shot (cleaned), 202', async () => {
  const f = setup();
  f.setLook('s2', 'clip');
  const reply = await f.remake('s2', { shot: `  ${WRITTEN}  ` });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual(reply.body.data.shot, { lineId: 's2', look: 'clip', state: 'queued', position: null, ahead: [] });
  const run = getClipRun(f.db, reply.body.data.job.id);
  assert.deepEqual(run.tasks.map((t) => [t.sceneId, t.shot, t.preview]), [['s2', `${WRITTEN}.`, true]]);
});

test('a line with the shot written in the script needs none in the body; a shot in the body wins', async () => {
  const f = setup({ written: ['s2', 's3'] });
  f.setLook('s2', 'clip');
  const reply = await f.remake('s2');
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(getClipRun(f.db, reply.body.data.job.id).tasks[0].shot, `${WRITTEN}.`);
  f.db.run("UPDATE ai_clip_runs SET status = 'cancelled'");
  f.setLook('s3', 'clip');
  const mine = await f.remake('s3', { shot: 'A small toy robot on a desk looks at three paper paths and rolls down one' });
  assert.equal(getClipRun(f.db, mine.body.data.job.id).tasks[0].shot, 'A small toy robot on a desk looks at three paper paths and rolls down one.');
});

test('no shot anywhere, a too short one, a web address or a private detail: refused in plain words, nothing queued', async () => {
  const f = setup();
  f.setLook('s2', 'clip');
  const before = approvalState(f.db, f.id);
  const asks = [
    [{}, /Write what point 2 shows first/],
    [{ shot: 'a robot' }, /too short/],
    [{ shot: 'A robot walks on https://example.com/robot across a desk at night' }, /web address/],
    [{ shot: 'A man called me on 9876543210 and walks across the road to the shop' }, /leave it out/],
  ];
  for (const [body, pattern] of asks) {
    const reply = await f.remake('s2', body);
    assert.equal(reply.status, 422, JSON.stringify(body));
    assert.equal(reply.body.ok, false);
    assert.match(reply.body.error.message, pattern);
  }
  assert.equal(f.runs().length, 0);
  assert.equal(approvalState(f.db, f.id), before);
});

test('the body takes only a look and a shot that is text of a sensible length', async () => {
  const f = setup();
  f.setLook('s2', 'clip');
  for (const body of [{ shot: 5 }, { shot: 'x'.repeat(1001) }, { shot: WRITTEN, extra: 1 }]) {
    const reply = await f.remake('s2', body);
    assert.equal(reply.status, 422, JSON.stringify(body).slice(0, 40));
  }
  assert.equal(f.runs().length, 0);
});

test('the make answer says needsShot for a clip line with no shot written; not for one that has it, nor for other looks', async () => {
  const f = setup({ written: ['s3'] });
  f.setLook('s2', 'clip');
  f.setLook('s3', 'clip');
  f.setLook('s4', 'text');
  const shots = Object.fromEntries((await f.make()).shots.map((s) => [s.lineId, s]));
  assert.equal(shots.s2.needsShot, true);
  assert.equal(shots.s3.needsShot, false);
  assert.equal('needsShot' in shots.s4, false);
});

test('a locked (approved) video: Make this shot is refused with its own plain words and a Fix, not a 500', async () => {
  const f = setup({ written: ['s2'] });
  f.setLook('s2', 'clip');
  f.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", f.id);
  const reply = await f.remake('s2');
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.equal(reply.body.error.message, 'This video is approved');
  assert.match(reply.body.error.hint, /Edit the script first/);
  assert.equal(f.runs().length, 0);
});

// ---- the clip itself ----

function serve(f, fn) {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const route = f.router.match(req.method, u.pathname);
    req.viaPhone = false;
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      fail(res, err);
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)).then(async () => {
    try {
      return await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

const kept = [];
function asset(f, { contentId = f.id, kind = 'ai_video', bytes = MP4, dir = paths.uploads } = {}) {
  const id = newId('ast');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.mp4`);
  fs.writeFileSync(file, bytes);
  kept.push(file);
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, ?, ?, 'c.mp4', 'x', 'generated', 'owned', '[]', ?, ?, '{}')", id, kind, file, contentId, nowIso());
  return id;
}

test('a clip of this video is served as video/mp4 (phone too: it only reads); another video, another kind, an unknown id: 404', async () => {
  const f = setup();
  const another = createContentItem(f.db, { title: 'Another video', series: 'ai-in-30', pillar: 'tutorial' });
  const mine = asset(f);
  const theirs = asset(f, { contentId: another.id });
  const page = asset(f, { kind: 'page_still' });
  await serve(f, async (base) => {
    const res = await fetch(`${base}/api/content/${f.id}/clips/${mine}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'video/mp4');
    assert.equal((await res.arrayBuffer()).byteLength, MP4.length);
    assert.equal((await fetch(`${base}/api/content/${another.id}/clips/${theirs}`)).status, 200, 'its own video serves it');
    for (const id of [page, 'ast_unknown', theirs]) {
      const gone = await fetch(`${base}/api/content/${f.id}/clips/${id}`);
      assert.equal(gone.status, 404, id);
      assert.equal((await gone.json()).error.code, 'not_found');
    }
    assert.equal((await fetch(`${base}/api/content/cnt_unknown/clips/${mine}`)).status, 404, 'an unknown video');
    assert.equal(phoneBlocked('GET', `/api/content/${f.id}/clips/${mine}`), false, 'it only reads: the phone may watch it');
  });
});

test('an odd id is 400 and nothing is read: spaces, dots, slashes, too long', async () => {
  const f = setup();
  await serve(f, async (base) => {
    for (const odd of ['bad%20id', '..%2F..%2Fx', 'a'.repeat(81), '%00', 'ast.mp4']) {
      assert.equal((await fetch(`${base}/api/content/${f.id}/clips/${odd}`)).status, 400, odd);
    }
    assert.equal((await fetch(`${base}/api/content/bad%20id/clips/ast_x`)).status, 400);
  });
});

test('a file that is not an MP4, a file that is gone, a file outside the uploads folder: 404 and no path in the answer', async () => {
  const f = setup();
  const notVideo = asset(f, { bytes: Buffer.from('<html>not a video</html>'.padEnd(64, ' ')) });
  const missing = asset(f);
  fs.rmSync(f.db.get('SELECT path FROM assets WHERE id = ?', missing).path);
  const outside = asset(f, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'asm-clip-out-')) });
  await serve(f, async (base) => {
    for (const id of [notVideo, missing, outside]) {
      const res = await fetch(`${base}/api/content/${f.id}/clips/${id}`);
      assert.equal(res.status, 404, id);
      assert.doesNotMatch(JSON.stringify(await res.json()), /[A-Za-z]:\\|\/Users\/|asm-clip-out/);
    }
  });
});

test('a ready clip has a previewUrl, in the make answer, that is that route; others have none', async () => {
  const f = setup({ written: ['s2'] });
  f.setLook('s2', 'clip');
  const assetId = asset(f);
  const at = nowIso();
  f.db.run(
    "INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, result_json, created_at, updated_at) VALUES ('acr_ready1', ?, ?, 'ltx', 'ltx2', 'done', ?, ?, ?, ?)",
    f.id, f.version.id, JSON.stringify([{ sceneId: 's2', n: 2, shot: WRITTEN, shape: 'portrait', seconds: 5, preview: true }]), JSON.stringify({ attached: [], clips: [{ sceneId: 's2', assetId }] }), at, at,
  );
  const shot = (await f.make()).shots.find((s) => s.lineId === 's2');
  assert.equal(shot.state, 'ready');
  assert.equal(shot.previewUrl, `/api/content/${f.id}/clips/${assetId}`);
});

// ---- round 3 ----

const LIMIT_WORDS = (n) => `This video can have at most 2 AI clips. Choose another look for shot ${n}.`;

test('a third AI clip line is refused with the limit words, nothing queued; a line that has a clip run may be made again', async () => {
  const f = setup({ written: ['s2', 's3', 's4'] });
  for (const id of ['s2', 's3', 's4']) f.setLook(id, 'clip');
  clipRun(f, { status: 'failed', lines: ['s2'], error: 'It stopped.' });
  clipRun(f, { status: 'done', lines: ['s3'], result: { attached: [], clips: [] } });
  const before = f.runs().length;
  const refused = await f.remake('s4');
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error.code, 'clip_limit');
  assert.equal(refused.body.error.message, LIMIT_WORDS(4));
  assert.equal(f.runs().length, before, 'nothing queued');
  assert.equal((await f.remake('s2')).status, 202, 'a line that already has one of the two clips');
});

test('the limit counts a clip the video shows now, and ignores a run that was cancelled', async () => {
  const f = setup({ written: ['s2', 's3', 's4'], shows: ['s5'] });
  for (const id of ['s2', 's3', 's4']) f.setLook(id, 'clip');
  clipRun(f, { status: 'failed', lines: ['s2'], error: 'It stopped.' });
  assert.equal((await f.remake('s4')).body.error.code, 'clip_limit', 'one shown + one run = two');
  const g = setup({ written: ['s2', 's3', 's4'] });
  for (const id of ['s2', 's3', 's4']) g.setLook(id, 'clip');
  clipRun(g, { status: 'cancelled', lines: ['s2'] });
  clipRun(g, { status: 'cancelled', lines: ['s3'] });
  assert.equal((await g.remake('s4')).status, 202, 'cancelled runs made nothing');
});

test('AI clip runs count toward the remake cap of the video: at the cap the existing words come back and nothing is queued', async () => {
  const f = setup({ written: ['s2'] });
  f.setLook('s2', 'clip');
  for (let i = 0; i < REMAKES_PER_VIDEO; i += 1) clipRun(f, { status: 'failed', lines: ['s2'], error: 'It stopped.' });
  const reply = await f.remake('s2');
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.equal(reply.body.error.code, 'remake_cap');
  assert.equal(reply.body.error.message, `You have made ${REMAKES_PER_VIDEO} shots again for this video.`);
  assert.equal(f.runs().length, REMAKES_PER_VIDEO);
  const g = setup({ written: ['s2'] });
  g.setLook('s2', 'clip');
  for (let i = 0; i < REMAKES_PER_VIDEO; i += 1) clipRun(g, { status: 'cancelled', lines: ['s2'] });
  assert.equal((await g.remake('s2')).status, 202, 'cancelled before they started: not counted');
});

test('AI clip runs that are waiting or making count toward the waiting cap of the video', async () => {
  const f = setup({ written: ['s5'] });
  f.setLook('s5', 'clip');
  for (const id of ['s2', 's3', 's4']) clipRun(f, { status: 'queued', lines: [id] });
  const reply = await f.remake('s5');
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.equal(reply.body.error.code, 'shot_queue_full');
  assert.equal(f.runs().length, 3);
});

test('one run at a time reaches the screen in its own words', async () => {
  const f = setup({ written: ['s2', 's3'] });
  f.setLook('s3', 'clip');
  clipRun(f, { status: 'running', lines: ['s2'] });
  const reply = await f.remake('s3');
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.equal(reply.body.error.code, 'clip_run_active');
  assert.equal(reply.body.error.message, 'One AI clip is made at a time for this video. It starts when the one being made is done.');
  assert.doesNotMatch(`${reply.body.error.message} ${reply.body.error.hint}`, /studio/i);
});

test('a clip row that points at a network path or at a file that is not an .mp4 is never opened: 404', async () => {
  const f = setup();
  const unc = asset(f);
  f.db.run('UPDATE assets SET path = ? WHERE id = ?', '\\\\evil.example\\share\\clip.mp4', unc);
  const html = asset(f);
  const htmlFile = path.join(paths.uploads, `${html}.html`);
  fs.writeFileSync(htmlFile, MP4);
  kept.push(htmlFile);
  f.db.run('UPDATE assets SET path = ? WHERE id = ?', htmlFile, html);
  await serve(f, async (base) => {
    for (const id of [unc, html]) {
      const res = await fetch(`${base}/api/content/${f.id}/clips/${id}`);
      assert.equal(res.status, 404, id);
      assert.doesNotMatch(JSON.stringify(await res.json()), /evil|share|\.html/);
    }
  });
});

test.after(() => { for (const file of kept) fs.rmSync(file, { force: true }); });
