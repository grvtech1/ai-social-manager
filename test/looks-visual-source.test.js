// S12c (Codex audit P0-1, S12 review L2): ONE visual-source rule for every look that puts something into scene.broll.
//   the render shows a scene's own media first (clipSourceFor), and shows your face, never the picture, on the opening point of a face-first video,
//   so a 3D shot, a Paper drawing, an AI clip or a captured page the look would put there is refused with a plain sentence, never applied and then not shown.
// 1 the words: an AI clip and a captured page say it the way a 3D shot does
// 2 the rule is the render's: the opening decision is the render's own function, and a cold open never changes it
// 3 selected = rendered: every look x scene state, decided by the render's own pure parts after Apply (zero silent substitutions)
// Pure: no database, no engine, no browser. The Apply route and the board are in test/api-looks-apply-visual-source.test.js.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/core/errors.js';
import { applyLooks, blockedShots, unsupportedMessage, unsupportedShots } from '../src/looks/apply-looks.js';
import { coldOpenOptions, resolveColdOpen } from '../src/content/cold-open.js';
import { shotBlocks } from '../src/looks/shot-blocks.js';
import { chooseLayout } from '../src/media/render.js';

const render = () => import('../src/media/render.js'); // loaded inside each test so a missing export fails that test, by name

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
};

// ---- 1 · the words ----

const NOUN = Object.freeze({ '3d': 'a 3D shot', riso: 'a Paper drawing', clip: 'an AI clip', screen: 'a captured page' });
const mediaOne = (look, n) => `Shot ${n} already shows your own media, so ${NOUN[look]} cannot go in. Choose another look for it.`;
const mediaMany = (look, list) => `Shots ${list} already show your own media, so ${NOUN[look]} cannot go in. Choose another look for them.`;
const opening = (look, n) => `Shot ${n} is the opening, where your face comes first, so ${NOUN[look]} cannot go in there. Choose another look for it.`;

test('the block words: an AI clip and a captured page say it the way a 3D shot does, with their own noun (one, several, the opening)', () => {
  assert.equal(unsupportedMessage([{ lineId: 'c', n: 3, look: 'clip', block: 'media' }]), mediaOne('clip', 3));
  assert.equal(unsupportedMessage([{ lineId: 'c', n: 3, look: 'screen', block: 'media' }]), mediaOne('screen', 3));
  assert.equal(unsupportedMessage([{ lineId: 'b', n: 2, look: 'clip', block: 'media' }, { lineId: 'd', n: 4, look: 'clip', block: 'media' }]), mediaMany('clip', '2 and 4'));
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: 'clip', block: 'opening' }]), opening('clip', 1));
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: 'screen', block: 'opening' }]), opening('screen', 1));
  assert.equal(unsupportedMessage([{ lineId: 'a', n: 1, look: '3d', block: 'opening' }]), opening('3d', 1), 'the 3D words did not change');
});

test('the block words: one sentence per look and reason, in the order 3D, Paper drawing, AI clip, captured page (his media first, then the opening); each shot is in one sentence only', () => {
  const lines = [
    { lineId: 'a', n: 1, look: 'screen', block: 'opening' },
    { lineId: 'b', n: 2, look: 'clip', block: 'media' },
    { lineId: 'c', n: 3, look: '3d', block: 'media' },
    { lineId: 'd', n: 4, look: 'riso', block: 'media' },
    { lineId: 'e', n: 5, look: 'screen', block: 'media' },
  ];
  assert.equal(unsupportedMessage(lines), [mediaOne('3d', 3), mediaOne('riso', 4), mediaOne('clip', 2), mediaOne('screen', 5), opening('screen', 1)].join(' '));
});

test('unsupportedShots / blockedShots: an AI clip or a captured page line with a block is refused; without a block, or another look with one, it is not', () => {
  const lines = [
    { lineId: 'a', n: 1, look: 'clip', block: 'media' },
    { lineId: 'b', n: 2, look: 'screen', block: 'opening' },
    { lineId: 'c', n: 3, look: 'clip' },
    { lineId: 'd', n: 4, look: 'screen' },
    { lineId: 'e', n: 5, look: 'text', block: 'media' },
    { lineId: 'f', n: 6, look: 'face', block: 'opening' },
  ];
  assert.deepEqual(unsupportedShots(lines).map((l) => l.lineId), ['a', 'b']);
  assert.deepEqual(blockedShots(lines).map((l) => l.lineId), ['a', 'b']);
});

// ---- 2 · the rule is the render's ----

const scene = (id, role, extra = {}) => ({ id, role, narration: `Line ${id}.`, visual: { type: 'card' }, ...extra });
const CAMERA = Object.freeze({ mode: 'camera', assetId: 'ast_face1' });
const settingsOf = (cameraLayout = 'face') => ({ presenter: { cameraLayout } });

test('the render owns the opening decision: opensWithFace is true only for the hook, first, in a face-first video', async () => {
  const { opensWithFace } = await render();
  const cells = [];
  for (const face of [true, false]) for (const i of [0, 1]) for (const role of ['hook', 'context', 'cta']) cells.push({ face, i, role });
  for (const c of cells) assert.equal(opensWithFace(c.face, c.i, { role: c.role }), c.face && c.i === 0 && c.role === 'hook', JSON.stringify(c));
});

test('the render calls that one decision where an AI clip, a captured page, a card and the opening point are drawn (a source pin: no copy of it is left)', () => {
  const source = fs.readFileSync(new URL('../src/media/render.js', import.meta.url), 'utf8');
  assert.ok((source.match(/opensWithFace\(/g) ?? []).length >= 5, 'the definition and four uses');
  assert.equal((source.match(/i === 0 && scene\.role === 'hook'/g) ?? []).length, 1, 'only the definition of opensWithFace spells the rule out');
});

test('shotBlocks says "opening" exactly where the render shows your face for the point: the same answer as the render for every presenter mode, layout, position and role', async () => {
  const { opensWithFace, clipSourceFor } = await render();
  const stub = { get: () => null };
  let counted = 0;
  for (const mode of ['none', 'camera', 'avatar', 'photo', 'animated']) {
    for (const layout of [undefined, 'face', 'split']) {
      for (const cameraLayout of ['face', 'split']) {
        for (const role of ['hook', 'context']) {
          const pkg = { ...(mode === 'none' ? {} : { presenter: { mode, assetId: 'ast_x', ...(layout ? { layout } : {}) } }), scenes: [scene('a', role), scene('b', 'context')] };
          const settings = settingsOf(cameraLayout);
          const face = ['face', 'mixed'].includes(chooseLayout(stub, settings, pkg));
          pkg.scenes.forEach((s, i) => {
            assert.equal(shotBlocks(pkg, settings)[s.id] === 'opening', opensWithFace(face, i, s), JSON.stringify({ mode, layout, cameraLayout, role, i }));
            counted += 1;
          });
          assert.equal(clipSourceFor(stub, pkg.scenes[0]).kind, 'visual', 'a scene with nothing in it shows its visual');
        }
      }
    }
  }
  assert.equal(counted, 120);
});

test('a cold open never changes the opening: it takes a body point\'s stock clip or screen recording, never the hook point and never an AI clip or a page', () => {
  const kinds = [undefined, 'ai', 'page', 'stock', 'recording', 'motion'];
  let counted = 0;
  for (const hookKind of kinds) {
    for (const bodyKind of kinds) {
      const withKind = (kind) => (kind ? { broll: { kind, assetId: `ast_${kind}`, ...(kind === 'motion' ? { motion: { type: 'big' } } : {}) } } : {});
      const pkg = { presenter: CAMERA, scenes: [scene('a', 'hook', withKind(hookKind)), scene('b', 'context', withKind(bodyKind))] };
      const options = coldOpenOptions(pkg);
      assert.ok(options.every((o) => o.sceneId !== 'a'), `the hook point is never the cold open (${hookKind})`);
      assert.ok(options.every((o) => ['stock', 'recording'].includes(o.kind)), `only real footage opens a video (${bodyKind})`);
      const chosen = resolveColdOpen(pkg, { production: {} });
      assert.equal(chosen?.sceneId ?? null, ['stock', 'recording'].includes(bodyKind) ? 'b' : null, `${hookKind} / ${bodyKind}`);
      counted += 1;
    }
  }
  assert.equal(counted, 36);
});

// ---- 3 · selected = rendered ----

const ASSETS = Object.freeze({
  ast_own: { id: 'ast_own', kind: 'image', path: 'own.png' },
  ast_rec: { id: 'ast_rec', kind: 'screen_recording', path: 'rec.mp4' },
  ast_old: { id: 'ast_old', kind: 'ai_video', path: 'old.mp4' },
  ast_stock: { id: 'ast_stock', kind: 'stock_video', path: 'stock.mp4' },
  ast_page_old: { id: 'ast_page_old', kind: 'page_capture', path: 'page-old.png' },
  ast_page_new: { id: 'ast_page_new', kind: 'page_capture', path: 'page-new.png' },
  ast_clip_new: { id: 'ast_clip_new', kind: 'ai_video', path: 'clip-new.mp4' },
  ast_master: { id: 'ast_master', kind: 'ai_video', path: 'master.mp4' },
});
const PAGE = Object.freeze({ kind: 'page', assetId: 'ast_page_new', page: Object.freeze({ url: 'https://example.com/a', title: 'Example' }) });
const CLIP = Object.freeze({ assetId: 'ast_clip_new', prompt: 'A clip', show: 'half' });
const MASTER = Object.freeze({ assetId: 'ast_master', prompt: 'A saved shot', show: 'full' });
const db = Object.freeze({ get: (_sql, id) => ASSETS[id] ?? null });

const OWN = { visual: { type: 'media', assetId: 'ast_own', label: 'Real screenshot' } };
const withBroll = (broll) => ({ broll });
/** The script of every scene state: s1 is the hook, `at` the scene a look is put on, `extra` what that scene (or s2 for the cold open) already shows. */
const STATES = Object.freeze([
  { key: 'empty', at: 's2', extra: {} },
  { key: 'own media', at: 's2', extra: OWN, media: true },
  { key: 'recording', at: 's2', extra: withBroll({ kind: 'recording', assetId: 'ast_rec' }) },
  { key: 'AI clip', at: 's2', extra: withBroll({ kind: 'ai', assetId: 'ast_old', prompt: 'old' }) },
  { key: 'stock clip', at: 's2', extra: withBroll({ kind: 'stock', assetId: 'ast_stock' }) },
  { key: 'page', at: 's2', extra: withBroll({ kind: 'page', assetId: 'ast_page_old', page: { url: 'https://example.com/old' } }) },
  { key: 'opening', at: 's1', extra: {}, opens: true },
  { key: 'opening, cold open', at: 's1', extra: {}, opens: true, cold: withBroll({ kind: 'recording', assetId: 'ast_rec' }) },
  { key: 'opening, own media', at: 's1', extra: OWN, opens: true, media: true },
  { key: 'photo presenter', at: 's1', extra: {}, presenter: { mode: 'photo', assetId: 'ast_photo' } },
  { key: 'split camera', at: 's1', extra: {}, presenter: { ...CAMERA, layout: 'split' } },
]);
const packageOf = (state) => deepFreeze({
  presenter: state.presenter ?? CAMERA,
  scenes: [
    scene('s1', 'hook', state.at === 's1' ? state.extra : {}),
    scene('s2', 'context', state.at === 's2' ? state.extra : state.cold ?? {}),
    scene('s3', 'context'),
  ],
});

/** What the render shows for scene i of this package: its own decision (clipSourceFor, and the face on the opening point), nothing copied. */
async function shownBy(pkg, settings, i) {
  const { clipSourceFor, opensWithFace } = await render();
  const face = ['face', 'mixed'].includes(chooseLayout(db, settings, pkg));
  const s = pkg.scenes[i];
  if (opensWithFace(face, i, s)) return { kind: 'face', assetId: null };
  const src = clipSourceFor(db, s);
  return { kind: src.kind, assetId: src.asset?.id ?? null };
}

/**
 * What each look must put on screen when it goes in. The look he chose on a scene that already shows it keeps what it shows: a scene with his recording is
 * already "Real screen", and a scene with a stock clip or his own media is already "Your face" (from-storyboard.js lookOfPoint: Apply writes nothing there).
 */
function wanted(look, state) {
  if (look === 'face' || look === 'text') {
    if (state.opens) return { kind: 'face', assetId: null };
    if (look === 'text') return { kind: 'motion', assetId: null };
    if (state.media) return { kind: 'media', assetId: 'ast_own' };
    return state.key === 'stock clip' ? { kind: 'stock', assetId: 'ast_stock' } : { kind: 'visual', assetId: null };
  }
  if (look === 'screen') return state.key === 'recording' ? { kind: 'recording', assetId: 'ast_rec' } : { kind: 'page', assetId: PAGE.assetId };
  if (look === 'clip') return { kind: 'ai', assetId: CLIP.assetId };
  return { kind: 'ai', assetId: MASTER.assetId };
}

// Every cell, by scene state (the order of STATES). 'ok' = applied, and what the render shows is what was chosen (or what the scene already showed);
// 'media' / 'opening' = Apply refused with that sentence and changed nothing; 'substituted' = applied, but the render shows something else.
// The one 'substituted' cell left is a Text card on his own media: the Text card is not in S12c's list (see the report).
// A Text card or Your face on the opening point of a face-first video is 'ok': the render shows your face with the hook line set big behind your head.
const GRID = Object.freeze({
  //            empty  own media  recording  AI clip  stock  page  opening  cold open  own@opening  photo  split
  face:   ['ok', 'ok',          'ok',      'ok',    'ok',  'ok', 'ok',    'ok',      'ok',        'ok',  'ok'],
  text:   ['ok', 'substituted', 'ok',      'ok',    'ok',  'ok', 'ok',    'ok',      'ok',        'ok',  'ok'],
  screen: ['ok', 'media',       'ok',      'ok',    'ok',  'ok', 'opening', 'opening', 'media',    'ok',  'ok'],
  clip:   ['ok', 'media',       'ok',      'ok',    'ok',  'ok', 'opening', 'opening', 'media',    'ok',  'ok'],
  '3d':   ['ok', 'media',       'ok',      'ok',    'ok',  'ok', 'opening', 'opening', 'media',    'ok',  'ok'],
  riso:   ['ok', 'media',       'ok',      'ok',    'ok',  'ok', 'opening', 'opening', 'media',    'ok',  'ok'],
});

/** One cell: what Apply did with this look on this scene state, as one word of GRID. A refusal must carry the board's sentence and leave the package as it was. */
async function outcomeOf(look, state) {
  const pkg = packageOf(state);
  const settings = settingsOf('face');
  const i = pkg.scenes.findIndex((s) => s.id === state.at);
  const before = JSON.stringify(pkg);
  let after;
  try {
    after = applyLooks({ pkg, looks: [{ lineId: state.at, look }], pages: { [state.at]: PAGE }, clips: { [state.at]: CLIP }, masters: { [state.at]: MASTER }, settings });
  } catch (err) {
    assert.ok(err instanceof AppError, `${look} x ${state.key}: ${err.message}`);
    assert.deepEqual([err.code, err.status], ['look_unsupported', 409]);
    const block = err.message === mediaOne(look, i + 1) ? 'media' : err.message === opening(look, i + 1) ? 'opening' : err.message;
    assert.equal(shotBlocks(pkg, settings)[state.at], block, 'the board says the same reason');
    assert.equal(JSON.stringify(pkg), before, 'a refusal changes nothing');
    return block;
  }
  assert.equal(JSON.stringify(pkg), before, 'the package he had is never changed');
  after.scenes.forEach((s, j) => { if (j !== i) assert.equal(s, pkg.scenes[j], 'the other points are the same objects'); });
  return JSON.stringify(await shownBy(after, settings, i)) === JSON.stringify(wanted(look, state)) ? 'ok' : 'substituted';
}

for (const look of Object.keys(GRID)) {
  test(`selected = rendered: ${look} on every scene state is either shown as chosen or refused with the block sentence`, async () => {
    assert.equal(GRID[look].length, STATES.length, 'one answer per scene state');
    const got = {};
    for (const state of STATES) got[state.key] = await outcomeOf(look, state);
    assert.deepEqual(got, Object.fromEntries(STATES.map((state, k) => [state.key, GRID[look][k]])));
  });
}

test('selected = rendered: a cold open leaves the opening point as it is: the AI clip look is refused on the hook although a recording opens the video from the next point', async () => {
  const state = STATES.find((s) => s.key === 'opening, cold open');
  const pkg = packageOf(state);
  assert.deepEqual(resolveColdOpen(pkg, settingsOf()), { sceneId: 's2', kind: 'recording' }, 'the cold open is on, from the second point');
  const { opensWithFace } = await render();
  assert.equal(opensWithFace(['face', 'mixed'].includes(chooseLayout(db, settingsOf(), pkg)), 0, pkg.scenes[0]), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-'));
  try {
    const file = path.join(dir, 'rec.mp4');
    fs.writeFileSync(file, 'x');
    const { coldOpenPlays } = await render();
    const withFile = { get: (_sql, id) => (id === 'ast_rec' ? { ...ASSETS.ast_rec, path: file } : ASSETS[id] ?? null) };
    assert.equal(coldOpenPlays(withFile, settingsOf(), pkg), true, 'the render opens with the recording over the first sentence');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
