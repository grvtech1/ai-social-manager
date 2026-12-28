// Where the app takes his place from before anything is encoded: what the whole video plans above him, and the scans kept with his takes.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { forSketch, headIn, headInSplit, placing, scanOwnClip } from '../src/media/his-place.js';
import { fileRender, overWorld } from './over-words-fixture.js';

const SIZE = { iw: 1080, ih: 1920 };
const VERSION = { id: 'ver_none', status: 'draft' };
const scan = (cy, h = 0.18, seconds = 20) => ({ fps: 2, rows: Array.from({ length: seconds * 2 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, cy, h, 1]) });
const asset = (db, id, kind, meta) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, created_at, meta_json) VALUES (?, ?, 'x', 'x', ?, 'user_upload', '', '', 'owned', '2026-12-01', ?)", id, kind, id, JSON.stringify(meta));
const scene = (id, over = {}) => ({ id, role: 'explanation', narration: 'Aaj ki baat bilkul seedhi hai.', visual: { type: 'title', headline: 'A long headline that is no pop-up at all' }, claimIds: [], ...over });
const video = (presenter = {}, over = {}) => ({ language: 'hinglish', scenes: [scene('p1')], sources: [], claims: [], cover: { text: 'AI ne police ko jhoothi tips di' }, presenter: { mode: 'camera', layout: 'face', ...presenter }, ...over });
const plan = (...parts) => ({ takePlan: { points: parts.map(([takeId, start, end]) => ({ sceneId: 'p1', takeId, start, end })) } });

test('his head comes from the parts of the takes the video is made of, before and after they are joined; one take without a scan and nobody knows', () => {
  const db = freshDb();
  asset(db, 'take_a', 'take_video', { takeFace: scan(0.47) });
  asset(db, 'take_b', 'take_video', { takeFace: scan(0.52) });
  asset(db, 'take_c', 'take_video', {});
  asset(db, 'joined', 'presenter_video', { joinedFrom: { engine: 'lines' } });
  const both = plan(['take_a', 2, 9], ['take_b', 0, 4]);
  const draft = headIn(db, video({}, both));
  assert.deepEqual(draft, { faceY: 0.47, headTop: 0.317, neck: 0.619 }, 'the lower chin is that of the second take');
  assert.deepEqual(headIn(db, video({ assetId: 'joined' }, both)), draft, 'the player before the join and the video after it');
  const line = (takeId, status = 'kept') => ({ id: `p1:${takeId}`, sceneId: 'p1', takeId, status, start: 0, end: 9 });
  const byLines = { takePlan: { ...plan(['take_c', 0, 4]).takePlan, lines: [line('take_a'), line('take_b', 'cut')] } };
  assert.equal(headIn(db, video({}, byLines)).neck, 0.569, 'the sentences he kept say which takes are in it');
  assert.equal(headIn(db, video({}, plan(['take_a', 2, 9], ['take_c', 0, 4]))), null);
  assert.equal(headIn(db, video()), null, 'nothing recorded yet');
});

test('for the drawing of "How it looks": what is above him whatever he chooses there, also for a video that has nobody on screen yet', () => {
  const db = freshDb();
  asset(db, 'take_a', 'take_video', { takeFace: scan(0.47) });
  const settings = settingsFor(db);
  const page = scene('p2', { broll: { kind: 'page', assetId: 'ast_x' } });
  const of = (presenter, more) => forSketch({ db, settings, version: VERSION, pkg: video(presenter, { ...plan(['take_a', 0, 9]), ...more }) });
  const his = of({}, { scenes: [scene('p1'), page] });
  assert.deepEqual([his.above.cards, his.head.faceY, his.safeTop], [false, 0.47, 220], 'a page on half the screen is counted by the drawing itself');
  const prompt = scene('p2', { visual: { type: 'prompt', text: 'Write a mail', label: 'Prompt' } });
  assert.equal(of({}, { scenes: [scene('p1'), prompt] }).above.cards, true);
  assert.equal(of({ mode: 'none' }, { scenes: [scene('p1')] }).above.cards, false);
});

test('a clip that was not joined from takes is scanned once and keeps its scan; the cloud\'s copy brings the head alone', async () => {
  const db = freshDb();
  asset(db, 'clip', 'presenter_video', { transcript: null });
  asset(db, 'cloud', 'presenter_video', { joinedFrom: {}, head: { faceY: 0.4, headTop: 0.25, neck: 0.5 } });
  let scans = 0;
  const once = async () => { scans += 1; return { width: 360, height: 640, ...scan(0.45) }; };
  const pkg = video({ assetId: 'clip' }, plan(['take_gone', 0, 5]));
  assert.equal(headIn(db, pkg), null);
  await scanOwnClip(db, pkg, { scan: once });
  await scanOwnClip(db, pkg, { scan: once });
  await scanOwnClip(db, video({ assetId: 'cloud' }), { scan: once });
  assert.equal(scans, 1);
  assert.equal(headIn(db, pkg).faceY, 0.45);
  assert.equal(headIn(db, video({ assetId: 'cloud' })).faceY, 0.4);
  await scanOwnClip(db, video(), { scan: once });
  const lines = [];
  asset(db, 'odd', 'presenter_video', {});
  await scanOwnClip(db, video({ assetId: 'odd' }), { scan: async () => { throw new Error('no face mesh'); }, log: (line) => lines.push(line) });
  assert.match(lines[0], /could not be measured/);
  asset(db, 'slow', 'presenter_video', {});
  await scanOwnClip(db, video({ assetId: 'slow' }), { scan: async () => { db.run("UPDATE assets SET meta_json = '{\"transcript\":\"heard meanwhile\"}' WHERE id = 'slow'"); return scan(0.45); } });
  const notes = JSON.parse(db.get("SELECT meta_json FROM assets WHERE id = 'slow'").meta_json);
  assert.equal(notes.transcript, 'heard meanwhile', 'what was written while it was looked at stays');
  assert.ok(notes.takeFace);
});

test('a clip scanned before the app kept the size of its picture is looked at once more for that; what was measured stays', async () => {
  const db = freshDb();
  asset(db, 'wide', 'presenter_video', { takeFace: scan(0.45) });
  const pkg = video({ assetId: 'wide' });
  assert.notEqual(headInSplit(db, pkg), null);
  let scans = 0;
  const sized = async () => { scans += 1; return { width: 1920, height: 1080, ...scan(0.3) }; };
  await scanOwnClip(db, pkg, { scan: sized });
  await scanOwnClip(db, pkg, { scan: sized });
  assert.equal(scans, 1);
  assert.equal(headInSplit(db, pkg), null, 'a wide picture: the seam stays where it was');
  assert.equal(headIn(db, pkg).faceY, 0.45);
});

test('his text cards bring him down while the next render draws them; an approved video keeps the place that its own finished video has', () => {
  const card = { takeId: 'tk_a', fromWord: 1, toWord: 3, from: 0.5, to: 1.9, look: 'text', by: 'owner', text: 'Bilkul seedhi baat' };
  const cards = (w) => placing({ db: w.db, settings: w.settings, version: w.now(), pkg: w.pkg }).above.cards;
  assert.equal(cards(overWorld({ inserts: [card] })), false, 'the switch is off');
  const w = overWorld({ inserts: [card], production: { editorCards: true } });
  assert.equal(cards(w), true);
  fileRender(w, { insertCards: [{ takeId: 'tk_a', fromWord: 1, toWord: 3 }] });
  w.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'h', 'approved', 'owner', ?)", newId('apr'), w.item.id, w.now().id, nowIso());
  assert.equal(cards(w), true, 'it was approved with its cards');
  w.db.run("UPDATE renders SET timings_json = '{}'");
  assert.equal(cards(w), false, 'it was approved before there were cards');
});

test('his place: as he filmed himself, framed as before with cards over him, and the black bars of a webcam recording are taken off first', () => {
  const db = freshDb();
  asset(db, 'take_a', 'take_video', { takeFace: scan(0.47) });
  const settings = settingsFor(db);
  const of = (pkg, how) => placing({ db, settings, version: VERSION, pkg }).at(SIZE, how);
  const own = of(video({}, plan(['take_a', 0, 9])));
  assert.deepEqual([own.cropY, own.shift, own.faceAt, own.hairAt, own.neckAt], [0, 0, 0.47, 609, 1092]);
  const card = { scenes: [scene('p1', { visual: { type: 'prompt', text: 'Write a mail', label: 'Prompt' } })] };
  const low = of(video({}, { ...plan(['take_a', 0, 9]), ...card }));
  assert.deepEqual([low.shift, Math.round(low.faceAt * 1000)], [172, 560], 'his measured face, not the number of Setup');
  const chosen = of(video({ focusY: 0.42 }, { ...plan(['take_a', 0, 9]), ...card }));
  assert.equal(chosen.shift, 268, 'his own choice in "How it looks" still counts there');
  const barred = of(video({}, plan(['take_a', 0, 9])), { bars: { iw: 1080, ih: 1920, x: 0, y: 240, w: 1080, h: 1440 } });
  assert.equal(barred.hairAt, Math.round(((0.317 * 1920 - 240) / 1440) * 1920));
});

test('a studio or depth video that opens with the title is planned low before its cut-out exists; without a model it is not', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const hook = { scenes: [scene('hook', { role: 'hook' }), scene('p1')] };
  const before = process.env.ASM_NO_MODEL_DOWNLOADS;
  try {
    process.env.ASM_NO_MODEL_DOWNLOADS = '0';
    assert.equal(placing({ db, settings, version: VERSION, pkg: video({ background: 'studio' }, hook) }).above.cutOut, true);
    assert.equal(placing({ db, settings, version: VERSION, pkg: video({ look: 'depth' }, hook) }).at(SIZE).shift > 200, true);
    assert.equal(placing({ db, settings, version: VERSION, pkg: video({ look: 'polish' }, hook) }).above.cutOut, false);
    process.env.ASM_NO_MODEL_DOWNLOADS = '1';
    assert.equal(placing({ db, settings, version: VERSION, pkg: video({ background: 'studio' }, hook) }).above.cutOut, false);
  } finally {
    if (before === undefined) delete process.env.ASM_NO_MODEL_DOWNLOADS;
    else process.env.ASM_NO_MODEL_DOWNLOADS = before;
  }
});
