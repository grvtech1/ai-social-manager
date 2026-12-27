// The storyboard's points changed directly: where a point plays (your face / half / full), a point
// moved earlier or later, a point taken out — the hook stays first, a closing call to action last; a
// video joined from his takes is joined again in the new order, a recording made in one go is not cut
// to a new one; and the stills of his takes for the Takes tab.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { movePoint, removePoint } from '../src/content/point-order.js';
import { quickLayout } from '../src/content/edit-chat.js';
import { takeFrame, takeFramesDir, FRAME } from '../src/media/take-frames.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';

function setup({ mode = 'camera', assetMeta = null } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Order', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const roles = ['hook', 'explanation', 'context', 'takeaway', 'cta'];
  const scenes = roles.map((role, i) => {
    const { beats: _b, delivery: _d, broll: _r, layout: _l, shot: _s, ...s } = base.scenes[i % base.scenes.length];
    return { ...s, id: `p${i + 1}`, role, narration: `Point ${i + 1} ki line yahan hai.`, claimIds: i === 2 ? ['c3'] : i === 3 ? ['c4'] : [] };
  });
  scenes[1] = { ...scenes[1], layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } };
  let assetId = null;
  if (assetMeta) {
    assetId = newId('ast');
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', ?, 'clip.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", assetId, path.join(paths.uploads, `${assetId}.mp4`), item.id, nowIso(), JSON.stringify(assetMeta));
  }
  const pkg = {
    ...base,
    scenes,
    presenter: { mode, assetId, focusY: 0.4 },
    claims: [{ id: 'c3', text: 'A fact of point 3', type: 'confirmed_fact', sourceIds: [] }, { id: 'c4', text: 'A fact of point 4', type: 'confirmed_fact', sourceIds: [] }],
    storyboard: { madeAt: nowIso(), by: 'rules', approvedAt: null, scenes: scenes.map((s) => ({ sceneId: s.id, kind: s.broll ? 'big' : 'face', by: 'rules', why: 'x', notes: [] })) },
  };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item };
}

const ids = (db, id) => currentVersion(db, id).package.scenes.map((s) => s.id);

test('movePoint: a middle point moves up or down; the hook stays first and the call to action last; the storyboard follows', () => {
  const { db, settings, item } = setup();
  const r = movePoint(db, settings, item.id, 'p3', 'up');
  assert.deepEqual(ids(db, item.id), ['p1', 'p3', 'p2', 'p4', 'p5']);
  assert.ok(r.waitingFor, 'no recording yet: the new script waits for it');
  assert.deepEqual(currentVersion(db, item.id).package.storyboard.scenes.map((s) => s.sceneId), ['p1', 'p3', 'p2', 'p4', 'p5']);
  assert.throws(() => movePoint(db, settings, item.id, 'p3', 'up'), /hook stays the first/);
  assert.throws(() => movePoint(db, settings, item.id, 'p1', 'down'), /hook stays the first/);
  assert.throws(() => movePoint(db, settings, item.id, 'p4', 'down'), /call to action stays the last/);
  assert.throws(() => movePoint(db, settings, item.id, 'p5', 'up'), /call to action stays the last/);
  assert.throws(() => movePoint(db, settings, item.id, 'p2', 'sideways'), /up or down/);
  assert.throws(() => movePoint(db, settings, item.id, 'nope', 'up'), /not found/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'point.move'").n, 1);
});

test('removePoint: a point goes with the claims only it carried; the hook stays; at least three points remain', () => {
  const { db, settings, item } = setup();
  removePoint(db, settings, item.id, 'p3');
  const pkg = currentVersion(db, item.id).package;
  assert.deepEqual(pkg.scenes.map((s) => s.id), ['p1', 'p2', 'p4', 'p5']);
  assert.deepEqual(pkg.claims.map((c) => c.id), ['c4'], 'the claim only point 3 carried goes with it');
  assert.equal(pkg.storyboard.scenes.length, 4);
  assert.throws(() => removePoint(db, settings, item.id, 'p1'), /hook stays/);
  removePoint(db, settings, item.id, 'p4');
  assert.throws(() => removePoint(db, settings, item.id, 'p2'), /at least 3 points/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'point.remove'").n, 2);
});

test('a recording made in one go is not cut to a new order; a clip joined from takes is joined again, its plan in the new order', () => {
  const one = setup({ assetMeta: {} });
  assert.throws(() => movePoint(one.db, one.settings, one.item.id, 'p3', 'up'), /Your camera clip says the points in the order you recorded them/);
  assert.throws(() => removePoint(one.db, one.settings, one.item.id, 'p3'), /camera clip/);
  const joined = setup({ assetMeta: { joinedFrom: { madeAt: nowIso(), segments: [] } } });
  const pkg = currentVersion(joined.db, joined.item.id).package;
  const point = (sceneId) => ({ sceneId, takeId: 'ast_t', start: 0, end: 1, score: 0.9, why: 'x', added: [], drop: [], alternatives: [] });
  addVersion(joined.db, joined.item.id, { ...pkg, takePlan: { madeAt: nowIso(), by: 'machine', points: pkg.scenes.map((s) => point(s.id)) } }, { createdBy: 'test' });
  const r = movePoint(joined.db, joined.settings, joined.item.id, 'p2', 'down');
  assert.equal(r.rejoining, true);
  assert.deepEqual(currentVersion(joined.db, joined.item.id).package.takePlan.points.map((p) => p.sceneId), ['p1', 'p3', 'p2', 'p4', 'p5']);
  assert.equal(joined.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.join'").n, 1, 'the takes are joined again');
  removePoint(joined.db, joined.settings, joined.item.id, 'p4');
  assert.deepEqual(currentVersion(joined.db, joined.item.id).package.takePlan.points.map((p) => p.sceneId), ['p1', 'p3', 'p2', 'p5']);
  // A voice recording for a video without a presenter is fixed too.
  const voice = setup({ mode: 'none' });
  voice.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at) VALUES (?, 'audio_narration', 'x.wav', 'n.wav', 'x', 'user_upload', 'owned', 1, ?, ?)", newId('ast'), voice.item.id, nowIso());
  assert.throws(() => movePoint(voice.db, voice.settings, voice.item.id, 'p3', 'up'), /Your recorded voice/);
});

test('quickLayout: your face, half or full for one point, without any AI; half or full only for a point with a page or card', async () => {
  const { db, settings, item } = setup();
  const full = await quickLayout({ db, settings, contentId: item.id, sceneId: 'p2', layout: 'full' });
  assert.deepEqual(full.changed, [2]);
  const p2 = currentVersion(db, item.id).package.scenes.find((s) => s.id === 'p2');
  assert.deepEqual([p2.layout, p2.shot, p2.broll.motion.type], ['face', 'cutaway', 'big']);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'storyboard.change'").n, 1, 'his change to the storyboard\'s choice is learned from');
  await assert.rejects(quickLayout({ db, settings, contentId: item.id, sceneId: 'p3', layout: 'half' }), /shows your face: choose a page or a card/);
  await quickLayout({ db, settings, contentId: item.id, sceneId: 'p2', layout: 'face' });
  assert.equal(currentVersion(db, item.id).package.scenes.find((s) => s.id === 'p2').broll, undefined);
  await assert.rejects(quickLayout({ db, settings, contentId: item.id, sceneId: 'p2', layout: 'sideways' }), /your face, on half the screen or full screen/);
});

test('takeFrame: a still of a take at a time, made once and kept; several asked at once are made one after another', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  const take = { id, path: file };
  const [a, b, again] = await Promise.all([takeFrame(take, 1.25), takeFrame(take, 2), takeFrame(take, 1.27)]);
  assert.equal(a, again, 'the same still once (times to a tenth of a second)');
  assert.ok(a.startsWith(takeFramesDir(id)) && a.endsWith('1300.jpg') && b.endsWith('2000.jpg'));
  await assert.rejects(takeFrame(take, 9), /No picture at that time/, 'past the end of the take: no still');
  const v = (await probe(a)).streams[0];
  assert.deepEqual([v.width, v.height], [FRAME.w, FRAME.h]);
  const made = fs.statSync(a).mtimeMs;
  await takeFrame(take, 1.25);
  assert.equal(fs.statSync(a).mtimeMs, made, 'kept, not made again');
  fs.rmSync(takeFramesDir(id), { recursive: true, force: true });
});

test('takeFrame: a take whose file is gone is refused at once, without FFmpeg and without a folder', async () => {
  const id = 'ast_gone0000000000001';
  await assert.rejects(takeFrame({ id, path: path.join(paths.uploads, 'gone.webm') }, 0), (err) => err.status === 404 && /file of this take is gone/.test(err.message));
  assert.equal(fs.existsSync(takeFramesDir(id)), false);
});

test('takeFramesDir: only an id the app makes names a stills folder (a restored backup cannot point it elsewhere)', async () => {
  assert.ok(takeFramesDir('ast_0mv9xj3t22c99c8aef5'));
  for (const bad of ['x/../../..', '..', 'ast_../..', 'AST_ABCDEFG', 'ast_', '', 'ast_abc\\..\\..', 'ast_abcdefg/x']) assert.equal(takeFramesDir(bad), null, bad);
  await assert.rejects(takeFrame({ id: 'x/../../..', path: 'x.mp4' }, 1), /Not a take of this app/);
});
