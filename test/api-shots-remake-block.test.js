// S12d review follow-up: "Make it again" (POST /api/content/:id/shots/:lineId/remake) never starts a run for a line whose look the video can never show.
// A remake always starts a NEW run, so the legacy exemption of blockFor (a clip the saved video already shows is not newly refused by Apply) does NOT apply here: the clip
// a new run makes would be ignored by the render in the same two places (his own media, the opening of a face-first video). Refused with the sentence Apply says, 409
// look_unsupported, before the look is checked for the PC (a blocked line never says "Kaggle hours used up"), with no AI-clip run, no job and no cost.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, setupScript } from './looks-make-helpers.js';

const clipsToken = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_main' };
const SHOT = 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step';
const OWN = { type: 'media', assetId: 'ast_own1', label: 'Real screenshot' };
const SHOWN_CLIP = { kind: 'ai', assetId: 'ast_shown', prompt: 'a robot' };
const MEDIA_CLIP = 'Shot 2 already shows your own media, so an AI clip cannot go in. Choose another look for it.';
const OPEN_CLIP = 'Shot 1 is the opening, where your face comes first, so an AI clip cannot go in there. Choose another look for it.';
const OPEN_PAGE = 'Shot 1 is the opening, where your face comes first, so a captured page cannot go in there. Choose another look for it.';
const MEDIA_3D = 'Shot 2 already shows your own media, so a 3D shot cannot go in. Choose another look for it.';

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

/** A scripted video (a camera presenter, face-first); `scenes` = { sceneId: patch } on the saved package. */
function setup({ scenes = {}, deps = SIGNAL_DEPS } = {}) {
  const f = setupScript({ mutate: (p) => ({ ...p, scenes: p.scenes.map((s) => (scenes[s.id] ? { ...s, ...scenes[s.id] } : s)) }) });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: clipsToken, log: quiet };
  registerLooks(router, ctx);
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps }));
  const id = f.item.id;
  const entry = (lineId, look) => {
    const scene = f.pkg.scenes.find((s) => s.id === lineId);
    return { lineId, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: listRows(f.db, id).find((r) => r.line_id === lineId || r.lineId === lineId)?.rev ?? 0 };
  };
  return {
    ...f, router, id,
    setLook: (lineId, look) => applyPlan(f.db, { contentId: id, versionId: f.version.id, entries: [entry(lineId, look)], source: 'owner', actor: 'owner', replaceOwner: true }),
    remake: async (lineId, body = {}) => call(router, 'POST', `/api/content/${id}/shots/${lineId}/remake`, { versionId: (await call(router, 'GET', `/api/content/${id}/make`)).body.data.versionId, ...body }),
    started: () => ({ clipRuns: f.db.all('SELECT id FROM ai_clip_runs').length, state: approvalState(f.db, id) }),
  };
}

/** The route refused with the one sentence and started nothing: no clip run, no job row, no version, no approval touched. */
async function assertRefused(f, lineId, sentence, body) {
  const before = f.started();
  const reply = await f.remake(lineId, body);
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.error.code, reply.body.error.message, reply.body.error.details], ['look_unsupported', sentence, { shots: [Number(lineId.slice(1))] }]);
  assert.deepEqual(f.started(), before, 'nothing was started');
}

test('an AI clip on a line that shows his own media is refused with the Apply sentence, and no AI-clip run is started', async () => {
  const f = setup({ scenes: { s2: { visual: OWN } } });
  f.setLook('s2', 'clip');
  await assertRefused(f, 's2', MEDIA_CLIP, { shot: SHOT });
});

test('an AI clip on the opening of a face-first video is refused, with or without the shot written', async () => {
  const f = setup();
  f.setLook('s1', 'clip');
  await assertRefused(f, 's1', OPEN_CLIP, { shot: SHOT });
  await assertRefused(f, 's1', OPEN_CLIP);
});

test('Real screen on the opening, and a 3D shot on his own media, are refused too: no shot job is queued', async () => {
  const screen = setup();
  screen.setLook('s1', 'screen');
  await assertRefused(screen, 's1', OPEN_PAGE);
  const threeD = setup({ scenes: { s2: { visual: OWN } } });
  threeD.setLook('s2', '3d');
  await assertRefused(threeD, 's2', MEDIA_3D);
});

test('a clip already saved on the opening (the video is fine as rendered) is still refused a remake: a new run would be ignored there too', async () => {
  const f = setup({ scenes: { s1: { broll: SHOWN_CLIP, layout: 'split' } } });
  f.setLook('s1', 'clip');
  await assertRefused(f, 's1', OPEN_CLIP, { shot: SHOT });
});

test('the look in the body counts: a line that is a Text card now, asked to be made as an AI clip, is refused where the clip cannot show', async () => {
  const f = setup({ scenes: { s2: { visual: OWN } } });
  f.setLook('s2', 'text');
  await assertRefused(f, 's2', MEDIA_CLIP, { look: 'clip', shot: SHOT });
});

test('the block is said before the PC check: with the Kaggle hours used up a blocked clip line still says why it cannot go in, and an open one says the hours', async () => {
  const f = setup({ deps: { ...SIGNAL_DEPS, kaggleOver: () => true }, scenes: { s2: { visual: OWN } } });
  f.setLook('s2', 'clip');
  f.setLook('s3', 'clip');
  await assertRefused(f, 's2', MEDIA_CLIP, { shot: SHOT });
  const open = await f.remake('s3', { shot: SHOT });
  assert.deepEqual([open.status, open.body.error.code], [409, 'look_unavailable'], 'the PC check is live in this setup');
});

test('a line that is not blocked still remakes as before: an AI clip on a body line starts one run (202); Your face and Text card on the opening are made at once (200)', async () => {
  const f = setup();
  f.setLook('s2', 'clip');
  const clip = await f.remake('s2', { shot: SHOT });
  assert.equal(clip.status, 202, JSON.stringify(clip.body));
  assert.equal(f.started().clipRuns, 1);
  f.setLook('s1', 'face');
  assert.equal((await f.remake('s1')).status, 200);
  f.setLook('s1', 'text');
  assert.equal((await f.remake('s1')).status, 200, 'the opening shows your face with the hook line: not in the rule');
});
