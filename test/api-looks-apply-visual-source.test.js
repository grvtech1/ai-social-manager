// S12c: Apply and the Make board give ONE answer for a 3D, Paper, AI clip or Real screen line on a scene the render would never play it on
// (his own media, or the opening of a face-first video): the same sentences, said before anything is asked to be made, with nothing written.
// 1 the board (GET make): the line says why (`block`); Your face, Text card and the lines that are not blocked say nothing
// 2 Apply: 409 look_unsupported with the sentences, before "not made yet" and before any clip or page is looked for; one line, one reason
// 3 a line that is not blocked answers as it did; the block is looked at again inside the write
// The pure rule and the matrix of every look x scene state are in test/looks-visual-source.test.js. No engine, no browser, no FFmpeg.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion } from '../src/content/store.js';
import { updateSettings } from '../src/core/settings.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, readyClip, setupScript } from './looks-make-helpers.js';
import { callRoute, routesOf, setLook } from './looks-master-helpers.js';

const MEDIA_CLIP = 'Shot 2 already shows your own media, so an AI clip cannot go in. Choose another look for it.';
const OPEN_PAGE = 'Shot 1 is the opening, where your face comes first, so a captured page cannot go in there. Choose another look for it.';
const OPEN_CLIP = 'Shot 1 is the opening, where your face comes first, so an AI clip cannot go in there. Choose another look for it.';
const OWN = { type: 'media', assetId: 'ast_own1', label: 'Real screenshot' };

/** A scripted video. `presenter`: 'face' (a camera presenter, face-first) | 'split' | 'none'. `media` = the ids of the scenes that show his own media. `looks` = { lineId: look }, every other line is a Text card. */
function video({ presenter = 'face', media = [], looks = {} } = {}) {
  const mutate = (p) => {
    const { presenter: _drop, ...bare } = p;
    const scenes = bare.scenes.map((s) => (media.includes(s.id) ? { ...s, visual: OWN } : s));
    return presenter === 'none' ? { ...bare, scenes } : { ...bare, scenes, presenter: { mode: 'camera', assetId: 'ast_face1', ...(presenter === 'split' ? { layout: 'split' } : {}) } };
  };
  const w = setupScript({ mutate });
  for (const id of w.lineIds) setLook(w, id, looks[id] ?? 'text');
  const router = routesOf(w);
  const shown = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const bodyOf = async () => { const d = await shown(); return { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId }; };
  const apply = async () => callRoute(router, 'POST', `/api/content/${w.item.id}/looks/apply`, await bodyOf());
  const direct = async ({ ctx = w.ctx, beforeWrite } = {}) => {
    const sent = await bodyOf();
    return applyLooksToVideo(ctx, w.item.id, { ...sent, revs: new Map(Object.entries(sent.revs)) }, { checks: OK_CHECKS, deps: SIGNAL_DEPS, beforeWrite });
  };
  const line = async (lineId) => (await shown()).lines.find((l) => l.lineId === lineId);
  const versions = () => w.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', w.item.id).n;
  const renders = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
  return { ...w, router, shown, apply, direct, line, versions, renders };
}
const refusal = (reply) => { assert.equal(reply.status, 409, JSON.stringify(reply.body)); return reply.body.error; };

// ---- 1 · the board ----

test('the board: an AI clip line on his own media says "media", a Real screen line on the opening of a face-first video says "opening"; Your face and Text card say nothing', async () => {
  const w = video({ media: ['s2', 's3'], looks: { s1: 'screen', s2: 'clip', s3: 'text', s4: 'face' } });
  assert.deepEqual(await w.line('s1').then((l) => [l.look, l.block]), ['screen', 'opening']);
  assert.deepEqual(await w.line('s2').then((l) => [l.look, l.block]), ['clip', 'media']);
  assert.equal(Object.hasOwn(await w.line('s3'), 'block'), false, 'a Text card on his own media: not in the rule (the report says why)');
  assert.equal(Object.hasOwn(await w.line('s4'), 'block'), false, 'Your face');
});

test('the board: a body line, a split video and a video with no presenter have no block for the same looks; his own media still does', async () => {
  const body = video({ looks: { s2: 'clip', s3: 'screen' } });
  assert.equal(Object.hasOwn(await body.line('s2'), 'block'), false);
  assert.equal(Object.hasOwn(await body.line('s3'), 'block'), false);
  for (const presenter of ['split', 'none']) {
    const w = video({ presenter, media: ['s3'], looks: { s1: 'screen', s2: 'clip', s3: 'screen' } });
    assert.equal(Object.hasOwn(await w.line('s1'), 'block'), false, `${presenter}: the opening has the picture`);
    assert.equal(Object.hasOwn(await w.line('s2'), 'block'), false, presenter);
    assert.equal((await w.line('s3')).block, 'media', presenter);
  }
});

// ---- 2 · Apply ----

test('Apply refuses an AI clip line on his own media before it asks for the clip: look_unsupported with the sentence, not "not made yet"; nothing is written', async () => {
  const w = video({ media: ['s2'], looks: { s1: 'face', s2: 'clip' } });
  const before = approvalState(w.db, w.item.id);
  const error = refusal(await w.apply());
  assert.deepEqual([error.code, error.message, error.details], ['look_unsupported', MEDIA_CLIP, { shots: [2] }]);
  await assert.rejects(w.direct(), (err) => err.code === 'look_unsupported' && err.message === MEDIA_CLIP);
  assert.equal(approvalState(w.db, w.item.id), before, 'no version, no job, no OK touched');
  assert.equal(w.renders(), 0);
});

test('Apply refuses a Real screen line on the opening of a face-first video before it asks for the page; an AI clip line there says it with its own noun', async () => {
  const screen = video({ looks: { s1: 'screen' } });
  const before = approvalState(screen.db, screen.item.id);
  const error = refusal(await screen.apply());
  assert.deepEqual([error.code, error.message, error.details], ['look_unsupported', OPEN_PAGE, { shots: [1] }]);
  assert.equal(approvalState(screen.db, screen.item.id), before);
  const clip = video({ looks: { s1: 'clip' } });
  assert.equal(refusal(await clip.apply()).message, OPEN_CLIP);
});

test('Apply says every blocked line in one answer, the board\'s sentences in the board\'s order (3D, Paper, AI clip, Real screen); a line is in one sentence only', async () => {
  const w = video({ media: ['s2'], looks: { s1: 'screen', s2: 'clip' } });
  const error = refusal(await w.apply());
  assert.equal(error.message, `${MEDIA_CLIP} ${OPEN_PAGE}`);
  assert.deepEqual(error.details, { shots: [1, 2] });
  const { blockedSentence } = await import('../public/v5/features/make/next.model.js');
  const board = (await w.shown()).lines.map((l) => ({ n: l.n, look: l.look, block: l.block }));
  assert.equal(blockedSentence(board), error.message, 'the Make screen says the same words');
});

test('a blocked line and a line that is not made, together: the block is said, nothing about the clip that is not made', async () => {
  const w = video({ media: ['s2'], looks: { s2: 'clip', s3: 'clip' } });
  assert.equal(refusal(await w.apply()).message, MEDIA_CLIP);
});

// ---- 3 · what is not blocked, and the write ----

test('a line that is not blocked answers as it did: an AI clip line on a body point that is not made is still "not made yet"; a Text card on his own media applies', async () => {
  const notMade = video({ looks: { s2: 'clip' } });
  const error = refusal(await notMade.apply());
  assert.deepEqual([error.code, error.message], ['shots_not_made', 'Shot 2 is not made yet.']);
  const text = video({ media: ['s2'], looks: { s2: 'text' } });
  const versions = text.versions();
  assert.equal((await text.apply()).status, 202);
  assert.equal(text.versions(), versions + 1, 'one new version');
});

test('an AI clip that is made goes in on a body point of a face-first video, and on the opening point of a split video: the render shows it there', async () => {
  const body = video({ looks: { s2: 'clip' } });
  readyClip(body, 's2');
  assert.equal((await body.apply()).status, 202);
  assert.equal(currentVersion(body.db, body.item.id).package.scenes[1].broll.kind, 'ai');
  const split = video({ presenter: 'split', looks: { s1: 'clip' } });
  readyClip(split, 's1');
  assert.equal((await split.apply()).status, 202);
  assert.equal(currentVersion(split.db, split.item.id).package.scenes[0].broll.kind, 'ai');
});

test('the block is looked at again inside the write: a layout that turns face-first after the outer checks refuses a made AI clip on the opening point; nothing is written', async () => {
  const w = video({ looks: { s1: 'clip' } });
  readyClip(w, 's1');
  updateSettings(w.db, { presenter: { cameraLayout: 'split' } }, 'test');
  const snapshot = { ...w.ctx, settings: { ...w.settings, presenter: { ...w.settings.presenter, cameraLayout: 'split' } } }; // what the request saw: split
  const before = approvalState(w.db, w.item.id);
  await assert.rejects(
    w.direct({ ctx: snapshot, beforeWrite: () => updateSettings(w.db, { presenter: { cameraLayout: 'face' } }, 'test') }),
    (err) => err.code === 'look_unsupported' && err.status === 409 && err.message === OPEN_CLIP,
  );
  assert.equal(approvalState(w.db, w.item.id), before, 'nothing was written');
  assert.equal(w.renders(), 0);
});
