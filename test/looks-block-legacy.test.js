// S12d review follow-ups (M2, L2): the block rule of S12c refuses a NEW selection, never a video that already has it.
// 1 a line whose AI clip or Real screen is already saved in the package (and so already in the rendered video: the render just ignores it on the opening) does not
//   newly block Apply, Next: Check or the approval, and gets no "Fix shot N"; a different new pick on that line, and 3D or Paper, are blocked as before
// 2 his own media on the opening point of a face-first video says "opening" (the render shows your face there): the sentence is true
// 3 a Real screen line that is a recording says "a screen recording", not "a captured page"
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { unsupportedMessage } from '../src/looks/apply-looks.js';
import * as SB from '../src/looks/shot-blocks.js'; // a namespace: a missing export fails its own test, not the file
import { approvalState, approveAndSchedule, setupScript } from './looks-make-helpers.js';
import { callRoute, routesOf, setLook } from './looks-master-helpers.js';

const OWN = { type: 'media', assetId: 'ast_own1', label: 'Real screenshot' };
const AI_BROLL = { kind: 'ai', assetId: 'ast_legacy_clip', prompt: 'A clip.' };
const REC_BROLL = { kind: 'recording', assetId: 'ast_legacy_rec', clipStart: 0, clipEnd: 4 };
const CAMERA = { mode: 'camera', assetId: 'ast_face1' };
const settingsOf = (cameraLayout = 'face') => ({ presenter: { cameraLayout } });
const scene = (id, role, extra = {}) => ({ id, role, narration: `Line ${id}.`, visual: { type: 'card' }, ...extra });

// ---- 1 · the pure rule ----

test('blockFor: an AI clip or Real screen that the package scene already shows is not blocked; a new pick on that scene, 3D and Paper are', () => {
  const pkg = { presenter: CAMERA, scenes: [scene('a', 'hook', { broll: AI_BROLL }), scene('b', 'hook', { broll: REC_BROLL }), scene('c', 'context', { visual: OWN, broll: AI_BROLL })] };
  const blocks = SB.shotBlocks(pkg, settingsOf());
  assert.deepEqual({ ...blocks }, { a: 'opening', c: 'media' }, 'b is not the first point: only the opening and his own media');
  assert.equal(SB.blockFor(pkg, blocks, 'a', 'clip'), null, 'the clip is already saved on the opening: the render ignores it, the video is fine as it is');
  assert.equal(SB.blockFor(pkg, blocks, 'a', 'screen'), 'opening', 'a page on top of the saved clip is a new pick');
  assert.equal(SB.blockFor(pkg, blocks, 'a', '3d'), 'opening');
  assert.equal(SB.blockFor(pkg, blocks, 'a', 'riso'), 'opening');
  assert.equal(SB.blockFor(pkg, blocks, 'a', 'face'), null, 'Your face is not in the rule');
  assert.equal(SB.blockFor(pkg, blocks, 'c', 'clip'), null, 'his own media with a clip already saved: the same, fine as it is');
  assert.equal(SB.blockFor(pkg, blocks, 'c', 'screen'), 'media');
  const plain = { presenter: CAMERA, scenes: [scene('a', 'hook')] };
  assert.equal(SB.blockFor(plain, SB.shotBlocks(plain, settingsOf()), 'a', 'clip'), 'opening', 'no clip saved yet: a new pick');
  const screenFirst = { presenter: CAMERA, scenes: [scene('a', 'hook', { broll: REC_BROLL })] };
  assert.equal(SB.blockFor(screenFirst, SB.shotBlocks(screenFirst, settingsOf()), 'a', 'screen'), null, 'a recording already saved on the opening');
  assert.equal(SB.blockFor(pkg, blocks, 'zzz', 'clip'), null, 'a line that is not in the package');
});

// ---- 2 · the opening says "opening", also on his own media ----

test('his own media on the opening point of a face-first video is "opening" (your face comes first there); on another point it is still "media"', () => {
  const pkg = { presenter: CAMERA, scenes: [scene('a', 'hook', { visual: OWN }), scene('b', 'context', { visual: OWN })] };
  assert.deepEqual({ ...SB.shotBlocks(pkg, settingsOf()) }, { a: 'opening', b: 'media' });
  assert.deepEqual({ ...SB.shotBlocks(pkg, settingsOf('split')) }, { a: 'media', b: 'media' }, 'a split video opens with the picture: his media is what plays on the first point too');
});

// ---- 3 · a recording is a screen recording ----

test('the Apply sentence for a Real screen line that is a screen recording says "a screen recording"; a page line still says "a captured page"', () => {
  const rec = { lineId: 'a', n: 1, look: 'screen', block: 'opening', evidence: { kind: 'recording', status: null } };
  const page = { lineId: 'b', n: 2, look: 'screen', block: 'media', evidence: { kind: 'page', status: null } };
  assert.equal(unsupportedMessage([rec]), 'Shot 1 is the opening, where your face comes first, so a screen recording cannot go in there. Choose another look for it.');
  assert.equal(unsupportedMessage([page]), 'Shot 2 already shows your own media, so a captured page cannot go in. Choose another look for it.');
  assert.equal(unsupportedMessage([{ lineId: 'c', n: 3, look: 'screen', block: 'media' }]), 'Shot 3 already shows your own media, so a captured page cannot go in. Choose another look for it.', 'no proof named: a page, as before');
});

// ---- 4 · a video that already has it: the board and Apply ----

/** `scenes` = { sceneId: patch } on the saved package; `looks` = { lineId: look }, every other line is Your face (the scenes as they are: nothing else changes). */
function video({ scenes = {}, looks = {} } = {}) {
  const mutate = (p) => ({ ...p, scenes: p.scenes.map((s) => (scenes[s.id] ? { ...s, ...scenes[s.id] } : s)) });
  const w = setupScript({ mutate, presenter: CAMERA });
  for (const id of w.lineIds) setLook(w, id, looks[id] ?? 'face');
  const router = routesOf(w);
  const shown = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const apply = async () => {
    const d = await shown();
    return callRoute(router, 'POST', `/api/content/${w.item.id}/looks/apply`, { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId });
  };
  const line = async (lineId) => (await shown()).lines.find((l) => l.lineId === lineId);
  return { ...w, router, shown, apply, line };
}
const OPENING_CLIP = { s1: { broll: AI_BROLL } };

test('the board: an AI clip already saved on the opening of a face-first video has no block (no "Fix shot 1"); a Real screen pick on it is blocked', async () => {
  const same = video({ scenes: OPENING_CLIP, looks: { s1: 'clip' } });
  assert.equal((await same.line('s1')).look, 'clip');
  assert.equal(Object.hasOwn(await same.line('s1'), 'block'), false);
  const other = video({ scenes: OPENING_CLIP, looks: { s1: 'screen' } });
  assert.equal((await other.line('s1')).block, 'opening', 'a new look on that line');
  const fresh = video({ looks: { s1: 'clip' } });
  assert.equal((await fresh.line('s1')).block, 'opening', 'no clip saved yet: a new pick');
});

test('Apply on a video that already has an AI clip on the opening changes nothing and is not refused (202, no job); a new pick is still refused', async () => {
  const w = video({ scenes: OPENING_CLIP, looks: { s1: 'clip' } });
  const before = approvalState(w.db, w.item.id);
  const reply = await w.apply();
  assert.deepEqual([reply.status, reply.body.data?.job ?? null], [202, null], JSON.stringify(reply.body));
  assert.equal(approvalState(w.db, w.item.id), before, 'nothing written');
  const fresh = video({ looks: { s1: 'clip' } });
  const refused = await fresh.apply();
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'look_unsupported']);
});

test('an approved video with a scheduled post, and a published one, answer the same: not refused, no version, the OK and the post are untouched', async () => {
  const approved = video({ scenes: OPENING_CLIP, looks: { s1: 'clip' } });
  approveAndSchedule(approved);
  const before = approvalState(approved.db, approved.item.id);
  const reply = await approved.apply();
  assert.deepEqual([reply.status, reply.body.data?.job ?? null], [202, null], JSON.stringify(reply.body));
  assert.equal(approvalState(approved.db, approved.item.id), before);
  const posted = video({ scenes: OPENING_CLIP, looks: { s1: 'clip' } });
  posted.db.run("UPDATE content_items SET state = 'published' WHERE id = ?", posted.item.id);
  const after = approvalState(posted.db, posted.item.id);
  const done = await posted.apply();
  assert.deepEqual([done.status, done.body.data?.job ?? null], [202, null], JSON.stringify(done.body));
  assert.equal(approvalState(posted.db, posted.item.id), after);
});

test('a Real screen recording already saved on the opening is the same: no block, Apply does not refuse it', async () => {
  const w = video({ scenes: { s1: { broll: REC_BROLL } }, looks: { s1: 'screen' } });
  assert.equal(Object.hasOwn(await w.line('s1'), 'block'), false);
  const reply = await w.apply();
  assert.notEqual(reply.body.error?.code, 'look_unsupported', JSON.stringify(reply.body));
});

test('the board carries remakeBlock for exactly the legacy line the remake route would refuse: an exempt clip on the opening has block null and remakeBlock "opening"', async () => {
  const legacy = video({ scenes: OPENING_CLIP, looks: { s1: 'clip' } });
  const row = await legacy.line('s1');
  assert.equal(Object.hasOwn(row, 'block'), false, 'not newly blocked');
  assert.equal(row.remakeBlock, 'opening');
  const fresh = video({ looks: { s1: 'clip' } });
  const blocked = await fresh.line('s1');
  assert.equal(blocked.block, 'opening', 'a new pick says it through block');
  assert.equal(Object.hasOwn(blocked, 'remakeBlock'), false, 'block already says it: no second field');
  const face = video({});
  assert.equal(Object.hasOwn(await face.line('s1'), 'remakeBlock'), false, 'Your face is not in the rule');
});
