// P07 Codex review H3 and H4: a 3D shot that the render would never play is refused, with one sentence, on the board and again by Apply.
//   H3 the scene shows his own media (visual.type 'media'): the render plays that, never the saved shot
//   H4 the opening point of a face-first video: the render skips an AI clip there (your face opens the video)
// 1 src/looks/shot-blocks.js (pure: which scenes), pinned to the render's own layout answer
// 2 unsupportedShots / unsupportedMessage with a `block`
// 3 the board (masterReady, GET make) and Apply (409 look_unsupported before any hashing, again inside the write); a normal video is unchanged
// Light: a tiny real 1 s master made by FFmpeg (skips without it); no engine, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion } from '../src/content/store.js';
import { updateSettings } from '../src/core/settings.js';
import { chooseLayout } from '../src/media/render.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { unsupportedMessage, unsupportedShots } from '../src/looks/apply-looks.js';
import { lineHash } from '../src/looks/text-hash.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState } from './looks-make-helpers.js';
import { callRoute, plantSaved, real, routesOf, setLook, world3d } from './looks-master-helpers.js';

const load = () => import('../src/looks/shot-blocks.js'); // loaded inside each test so a missing module fails that test, by name
const MASTER = Object.freeze({ assetId: 'ast_master1', prompt: '3D shot made in this app', show: 'full' });
const MEDIA_ONE = 'Shot 3 already shows your own media, so a 3D shot cannot go in. Choose another look for it.';
const MEDIA_TWO = 'Shots 2 and 4 already show your own media, so a 3D shot cannot go in. Choose another look for them.';
const OPENING = 'Shot 1 is the opening, where your face comes first, so a 3D shot cannot go in there. Choose another look for it.';
const PAPER = 'Shot 6 uses Paper drawing, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.';

// ---- 1 · the rule (pure) ----

const scene = (id, extra = {}) => ({ id, role: id === 'a' ? 'hook' : 'context', narration: `Line ${id}.`, visual: { type: 'card' }, ...extra });
const settingsOf = (cameraLayout = 'face') => ({ presenter: { cameraLayout } });
const own = { type: 'media', assetId: 'ast_own1', label: 'Real screenshot' };

test('shotBlocks: his own media blocks any scene; the opening hook of a face-first video blocks scene 1; nothing else does; the answer is frozen', async () => {
  const { shotBlocks } = await load();
  const camera = { mode: 'camera', assetId: 'ast_face1' };
  const pkg = { presenter: camera, scenes: [scene('a'), scene('b', { visual: own }), scene('c')] };
  const out = shotBlocks(pkg, settingsOf());
  assert.deepEqual({ ...out }, { a: 'opening', b: 'media' });
  assert.ok(Object.isFrozen(out));
  assert.deepEqual({ ...shotBlocks({ ...pkg, scenes: [scene('a', { visual: own }), scene('b')] }, settingsOf()) }, { a: 'opening' }, 'the opening scene of a face-first video is "opening" also over his own media: the render shows your face there');
  assert.deepEqual({ ...shotBlocks({ scenes: [scene('a'), scene('b', { visual: own })] }, settingsOf()) }, { b: 'media' }, 'no presenter: only the media scene (the real S11 runs)');
  assert.deepEqual({ ...shotBlocks({ ...pkg, presenter: { ...camera, layout: 'split' } }, settingsOf()) }, { b: 'media' }, 'split for this video');
  assert.deepEqual({ ...shotBlocks(pkg, settingsOf('split')) }, { b: 'media' }, 'split in Setup');
  assert.deepEqual({ ...shotBlocks({ ...pkg, presenter: { ...camera, layout: 'face' } }, settingsOf('split')) }, { a: 'opening', b: 'media' }, 'the video\'s own layout beats Setup');
  assert.deepEqual({ ...shotBlocks({ ...pkg, presenter: { mode: 'photo', assetId: 'ast_p' } }, settingsOf()) }, { b: 'media' }, 'a photo presenter is split throughout');
  assert.deepEqual({ ...shotBlocks({ ...pkg, scenes: [scene('a', { role: 'context' })] }, settingsOf()) }, {}, 'the opening rule is about the hook point');
  assert.deepEqual({ ...shotBlocks({ ...pkg, scenes: [scene('b'), scene('a')] }, settingsOf()) }, {}, 'only the FIRST point opens the video');
});

test('shotBlocks: the face-first rule is the render\'s own: the same answer as chooseLayout for every presenter mode, video layout and Setup layout', async () => {
  const { shotBlocks } = await load();
  let counted = 0;
  for (const mode of ['none', 'camera', 'avatar', 'photo', 'animated']) {
    for (const layout of [undefined, 'face', 'split']) {
      for (const cameraLayout of ['face', 'split']) {
        const pkg = { ...(mode === 'none' ? {} : { presenter: { mode, assetId: 'ast_x', ...(layout ? { layout } : {}) } }), scenes: [scene('a'), scene('b')] };
        const settings = settingsOf(cameraLayout);
        const faceFirst = ['face', 'mixed'].includes(chooseLayout(null, settings, pkg));
        assert.equal(shotBlocks(pkg, settings).a === 'opening', faceFirst, JSON.stringify({ mode, layout, cameraLayout }));
        counted += 1;
      }
    }
  }
  assert.equal(counted, 30);
});

// ---- 2 · the refusal words ----

test('unsupportedShots: a 3D line with a block is refused even with a master of its own; a line with no block and a master is let in; another look ignores the block', () => {
  const lines = [{ lineId: 'a', n: 1, look: '3d', block: 'opening' }, { lineId: 'b', n: 2, look: '3d' }, { lineId: 'c', n: 3, look: '3d', block: 'media' }, { lineId: 'd', n: 4, look: 'text', block: 'media' }];
  const masters = { a: MASTER, b: MASTER, c: MASTER, d: MASTER };
  assert.deepEqual(unsupportedShots(lines, masters).map((l) => l.lineId), ['a', 'c']);
  assert.deepEqual(unsupportedShots(lines.map((l) => ({ lineId: l.lineId, n: l.n, look: l.look })), masters).map((l) => l.lineId), [], 'without the blocks all of them are let in');
});

test('unsupportedMessage: the exact sentences for his own media (one, several) and the opening; they come before the old sentence, which is unchanged', () => {
  assert.equal(unsupportedMessage([{ lineId: 'c', n: 3, look: '3d', block: 'media' }]), MEDIA_ONE);
  assert.equal(unsupportedMessage([{ lineId: 'b', n: 2, look: '3d', block: 'media' }, { lineId: 'd', n: 4, look: '3d', block: 'media' }]), MEDIA_TWO);
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: '3d', block: 'opening' }]), OPENING);
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: '3d', block: 'opening' }, { lineId: 'c', n: 3, look: '3d', block: 'media' }]), `${MEDIA_ONE} ${OPENING}`);
  assert.equal(unsupportedMessage([{ lineId: 'f', n: 6, look: 'riso' }, { lineId: 'c', n: 3, look: '3d', block: 'media' }]), `${MEDIA_ONE} ${PAPER}`);
  assert.equal(unsupportedMessage([{ lineId: 'b', n: 2, look: '3d' }]), 'Shot 2 uses 3D, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.', 'a 3D line with no block: the old words');
});

// ---- 3 · the board and Apply ----

const shortFirstLine = (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : s)) }); // the 1 s test master fits its board length
const ASSET = 'ast_own1';

/**
 * A video whose line s1 is a 3D line with a saved shot of its words, the other lines Text cards. `presenter`: 'none' (the S11 real runs) | 'face' (a camera
 * presenter, face-first) | 'split' (a camera presenter, split for this video). `media` = the id of the scene that shows his own media. `look` = the look of s1 ('3d', or 'riso' for a Paper line).
 */
async function video(t, { presenter = 'none', media = null, plant = true, look = '3d' } = {}) {
  const mutate = (p) => {
    const { presenter: _drop, ...bare } = shortFirstLine(p);
    const scenes = media ? bare.scenes.map((s) => (s.id === media ? { ...s, visual: { type: 'media', assetId: ASSET, label: 'Real screenshot' } } : s)) : bare.scenes;
    return presenter === 'none' ? { ...bare, scenes } : { ...bare, scenes, presenter: { mode: 'camera', assetId: 'ast_face1', ...(presenter === 'split' ? { layout: 'split' } : {}) } };
  };
  const w = world3d(t, { mutate });
  setLook(w, 's1', look);
  for (const id of w.lineIds.slice(1)) setLook(w, id, 'text');
  const planted = plant ? await plantSaved(t, w) : null;
  const router = routesOf(w);
  const shown = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const bodyOf = async () => { const d = await shown(); return { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId }; };
  const apply = async () => callRoute(router, 'POST', `/api/content/${w.item.id}/looks/apply`, await bodyOf());
  const direct = async ({ deps = {}, beforeWrite, ctx = w.ctx } = {}) => {
    const sent = await bodyOf();
    return applyLooksToVideo(ctx, w.item.id, { ...sent, revs: new Map(Object.entries(sent.revs)) }, { checks: OK_CHECKS, deps: { ...SIGNAL_DEPS, ...deps }, beforeWrite });
  };
  const versions = () => w.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', w.item.id).n;
  const renders = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
  const line1 = async () => (await shown()).lines.find((l) => l.lineId === 's1');
  const scene1 = () => currentVersion(w.db, w.item.id).package.scenes.find((s) => s.id === 's1');
  return { ...w, planted, router, shown, apply, direct, versions, renders, line1, scene1 };
}
const refusal = (reply) => { assert.equal(reply.status, 409, JSON.stringify(reply.body)); return reply.body.error; };

test('H3 masterReady is false for a 3D line on a scene that shows his own media, even with a verified saved shot; true without the block', real, async (t) => {
  const w = await video(t, { media: 's1' });
  const { masterReady } = await import('../src/looks/shot-apply.js');
  const line = { lineId: 's1', look: '3d', textHash: lineHash(w.narration('s1')), seconds: 1 };
  assert.deepEqual({ ...masterReady(w.db, w.item.id, [line], w.settings) }, { s1: true }, 'without a block the saved shot is ready');
  assert.deepEqual({ ...masterReady(w.db, w.item.id, [{ ...line, block: 'media' }], w.settings) }, { s1: false });
});

test('H3 the board says it: the 3D line on his own media has block "media" and cannot apply; a normal 3D line has no block; another look on a media scene is not touched', real, async (t) => {
  const media = await video(t, { media: 's1' });
  const line = await media.line1();
  assert.deepEqual([line.look, line.canApply, line.block], ['3d', false, 'media']);
  const normal = await video(t);
  const fine = await normal.line1();
  assert.deepEqual([fine.look, fine.canApply], ['3d', true]);
  assert.equal(Object.hasOwn(fine, 'block'), false, 'a line with no block says nothing');
  const other = await video(t, { media: 's2' });
  assert.equal(Object.hasOwn((await other.shown()).lines.find((l) => l.lineId === 's2'), 'block'), false, 'a Text card on a media scene says nothing');
});

test('H3 Apply refuses a 3D line on his own media: 409 look_unsupported with the sentence, before any hashing (hash cap 0 never fires), no version, no render', real, async (t) => {
  const w = await video(t, { media: 's1' });
  const before = approvalState(w.db, w.item.id);
  const error = refusal(await w.apply());
  assert.deepEqual([error.code, error.message], ['look_unsupported', 'Shot 1 already shows your own media, so a 3D shot cannot go in. Choose another look for it.']);
  assert.deepEqual(error.details, { shots: [1] });
  await assert.rejects(w.direct({ deps: { hashCapMs: 0 } }), (err) => err.code === 'look_unsupported', 'refused before the hash');
  assert.equal(approvalState(w.db, w.item.id), before, 'nothing was written');
  assert.equal(w.renders(), 0, 'no render');
  assert.equal(w.scene1().broll, undefined);
});

test('H3 a normal video still applies; a Text card on a media scene applies', real, async (t) => {
  for (const options of [{}, { media: 's2' }]) {
    const w = await video(t, options);
    const reply = await w.apply();
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.equal(w.scene1().broll.assetId, w.planted.id, JSON.stringify(options));
  }
});

test('H4 a 3D shot on the opening point of a face-first video is refused (board and Apply); no presenter, or a split video, stays allowed', real, async (t) => {
  const first = await video(t, { presenter: 'face' });
  const line = await first.line1();
  assert.deepEqual([line.canApply, line.block], [false, 'opening']);
  const before = approvalState(first.db, first.item.id);
  const error = refusal(await first.apply());
  assert.deepEqual([error.code, error.message, error.details], ['look_unsupported', OPENING, { shots: [1] }]);
  await assert.rejects(first.direct({ deps: { hashCapMs: 0 } }), (err) => err.code === 'look_unsupported', 'refused before the hash');
  assert.equal(approvalState(first.db, first.item.id), before, 'nothing was written');
  assert.equal(first.renders(), 0);
  for (const presenter of ['none', 'split']) {
    const w = await video(t, { presenter });
    assert.equal((await w.line1()).canApply, true, presenter);
    assert.equal((await w.apply()).status, 202, presenter);
    assert.equal(w.scene1().broll.assetId, w.planted.id, presenter);
  }
});

test('H4 the block is looked at again inside the write: a layout that turns face-first after the outer checks is refused there with the opening sentence', real, async (t) => {
  const w = await video(t, { presenter: 'face' });
  updateSettings(w.db, { presenter: { cameraLayout: 'split' } }, 'test');
  const snapshot = { ...w.ctx, settings: { ...w.settings, presenter: { ...w.settings.presenter, cameraLayout: 'split' } } }; // what the request saw: split
  const before = approvalState(w.db, w.item.id);
  await assert.rejects(
    w.direct({ ctx: snapshot, beforeWrite: () => updateSettings(w.db, { presenter: { cameraLayout: 'face' } }, 'test') }),
    (err) => err.code === 'look_unsupported' && err.status === 409 && err.message === OPENING,
  );
  assert.equal(approvalState(w.db, w.item.id), before, 'nothing was written');
  assert.equal(w.renders(), 0);
});

// ---- L2: a Paper line has the same blocks, said in its own words ----

const PAPER_MEDIA_ONE = 'Shot 5 already shows your own media, so a Paper drawing cannot go in. Choose another look for it.';
const PAPER_OPENING = 'Shot 1 is the opening, where your face comes first, so a Paper drawing cannot go in there. Choose another look for it.';

test('L2 unsupportedMessage: a Paper line on his own media or the opening has its own sentences ("a Paper drawing cannot go in"); the 3D sentences are as they were; both together come 3D first', () => {
  assert.equal(unsupportedMessage([{ lineId: 'e', n: 5, look: 'riso', block: 'media' }]), PAPER_MEDIA_ONE);
  assert.equal(unsupportedMessage([{ lineId: 'b', n: 2, look: 'riso', block: 'media' }, { lineId: 'd', n: 4, look: 'riso', block: 'media' }]), 'Shots 2 and 4 already show your own media, so a Paper drawing cannot go in. Choose another look for them.');
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: 'riso', block: 'opening' }]), PAPER_OPENING);
  assert.equal(unsupportedMessage([{ lineId: 'e', n: 5, look: 'riso', block: 'media' }, { lineId: 'c', n: 3, look: '3d', block: 'media' }]), `${MEDIA_ONE} ${PAPER_MEDIA_ONE}`);
  assert.equal(unsupportedMessage([{ lineId: 'f', n: 6, look: 'riso' }]), PAPER, 'a Paper line with no block: the old words');
});

test('L2 Apply refuses a Paper line on his own media, or on the opening of a face-first video, with the sentence about a Paper drawing; before any hashing, nothing written', real, async (t) => {
  const media = await video(t, { media: 's1', look: 'riso', plant: false });
  const line = await media.line1();
  assert.deepEqual([line.look, line.canApply === true, line.block], ['riso', false, 'media'], 'the board says it too');
  const before = approvalState(media.db, media.item.id);
  const error = refusal(await media.apply());
  assert.deepEqual([error.code, error.message, error.details], ['look_unsupported', PAPER_MEDIA_ONE.replace('Shot 5', 'Shot 1'), { shots: [1] }]);
  assert.equal(approvalState(media.db, media.item.id), before);
  const face = await video(t, { presenter: 'face', look: 'riso', plant: false });
  const open = await face.line1();
  assert.deepEqual([open.canApply === true, open.block], [false, 'opening']);
  assert.deepEqual([refusal(await face.apply()).message], [PAPER_OPENING]);
});
