// B1 / S3: the master draws editor inserts, behind the switch production.editorCards (default OFF). With the switch off, or
// nothing to draw, a render's settings and fingerprints are exactly what they were before (the golden file was recorded
// from the code before the switch existed). A card is drawn only for a version that is not approved or scheduled
// (cardsAllowed). Heavy checks (a real render, the decoded frames) are the trace: test/editor-insert-trace.test.js.
// The recorded fingerprints were taken again on 26 Dec: the scenario says "about 3.5", and such a number no longer counts up (fingerprintFixes, pops);
// and on 28 Dec: he stands where he filmed himself (fingerprintFixes, place), and the captions break by a new rule (CAPTION_LAYOUT_VERSION 4; with version 3 the old ones
// still come out). The render settings are the first ones.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultSettings, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { canReuseRender, renderFingerprints, renderSettings } from '../src/media/render.js';
import { settingsSchema } from '../src/core/settings.js';
import { withCardStyle } from '../src/media/card-style.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { CARD_COLOR, cardBox } from './insert-trace-fixture.js';
import { INSERTS, golden, scenario, switchKnown } from './insert-draw-scenarios.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'insert-draw-golden.json'), 'utf8'));
const overlay = () => import('../src/media/insert-overlay.js');
const FACE_FULL_AT = 0.56;

// ---- CK1: with the switch off, or nothing to draw, everything a render is made from is as before ----

test('guard (green before and after) CK1: no inserts, switch off or absent: renderSettings and fingerprints are the recorded ones', () => {
  assert.deepEqual(golden(scenario({ editorCards: false })), GOLDEN.noInserts);
  assert.deepEqual(golden(scenario({})), GOLDEN.noInserts);
});

test('guard (green before and after) CK1 (a): switch off, drawable inserts in the package: the recorded renderSettings and fingerprints', () => {
  assert.deepEqual(golden(scenario({ inserts: INSERTS, editorCards: false })), GOLDEN.withInserts);
  assert.notDeepEqual(GOLDEN.withInserts.fingerprints, GOLDEN.noInserts.fingerprints, 'the inserts themselves are in the fingerprint (as before)');
});

test('CK1 (b): switch ON, no drawable insert: the recorded renderSettings and fingerprints', () => {
  assert.ok(switchKnown(), 'the switch production.editorCards exists');
  assert.deepEqual(golden(scenario({ editorCards: true })), GOLDEN.noInserts);
  const threeD = [{ ...INSERTS[0], look: '3d' }, { ...INSERTS[1], text: undefined }].map((i) => JSON.parse(JSON.stringify(i)));
  const s = scenario({ inserts: threeD, editorCards: true });
  assert.deepEqual(golden(s).fingerprints, golden(scenario({ inserts: threeD, editorCards: false })).fingerprints, 'a 3D insert and one without text are not drawn: no key');
});

// ---- the switch: where it lives ----

test('production.editorCards: a boolean, off in the defaults, and an older saved settings file without it loads as off', () => {
  assert.equal(defaultSettings().production.editorCards, false);
  const old = JSON.parse(JSON.stringify(defaultSettings()));
  delete old.production.editorCards;
  const parsed = settingsSchema.safeParse(old);
  assert.ok(parsed.success, 'an older settings file still loads');
  assert.equal(parsed.data.production.editorCards, false);
  assert.equal(settingsSchema.safeParse({ ...old, production: { ...old.production, editorCards: 'yes' } }).success, false, 'only a boolean');
});

test('the Settings page lists the switch right after the punch-in switch, with its label and hint', async () => {
  const { FIELDS } = await import('../public/v2/features/settings/settings-b.fields.js');
  const { settingsB } = await import('../public/v2/strings/en.settings.js');
  const video = FIELDS.voice.video;
  const at = video.findIndex((d) => d.path === 'production.editorCards');
  assert.ok(at > 0, 'the switch is in the Video tab');
  assert.equal(video[at].kind, 'switch');
  assert.equal(video[at].level, 'more');
  assert.equal(video[at - 1].path, 'production.autoPunchIn');
  assert.deepEqual(settingsB.f['production.editorCards'], { label: 'Show editor cards in the video', hint: 'Cards you put over your words in the editor are drawn into new videos. Videos you already approved are never changed.' });
});

// ---- the constants the trace and the render share ----

test('INSERT_CARD_COLOR is the trace fixture\'s colour; insertCardBox is the pop-up zone and the fixture\'s box', async () => {
  const { INSERT_CARD_COLOR, insertCardBox } = await overlay();
  assert.deepEqual([...INSERT_CARD_COLOR], [...CARD_COLOR]);
  const safeTop = defaultSettings().production.safeArea.top;
  const headTopY = Math.round(FACE_FULL_AT * 1920 - 330);
  const box = insertCardBox({ safeTop, headTopY });
  assert.deepEqual(box, { x: 72, y: safeTop + 40, w: 1080 - 144, h: Math.max(200, headTopY - 30 - (safeTop + 40)) }, 'the zone the pop-ups use (render.js)');
  const fixture = cardBox(defaultSettings());
  assert.deepEqual([box.x / 1080, (box.x + box.w) / 1080, box.y / 1920, (box.y + box.h) / 1920], [fixture.x0, fixture.x1, fixture.y0, fixture.y1], 'the box the fixture reads');
  assert.ok((box.y + box.h) / 1920 < 0.42, 'it ends above the frame-code bands');
  assert.equal(insertCardBox({ safeTop: 0, headTopY: 100 }).h, 200, 'never shorter than 200 px, as the pop-ups');
});

// ---- cardsAllowed: one condition at a time ----

function allowedScenario() {
  const s = scenario({ inserts: INSERTS, editorCards: true });
  const approval = (patch = {}) => s.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at, revoked_at) VALUES (?, ?, ?, 'h', ?, 'owner', ?, ?)", newId('apr'), s.item.id, s.version.id, patch.decision ?? 'approved', nowIso(), patch.revokedAt ?? null);
  const post = (state) => s.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'apr_x', ?, 'publish', ?, ?)", newId('pst'), s.item.id, s.version.id, state, nowIso(), nowIso());
  const setState = (state) => s.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, s.item.id);
  return { ...s, approval, post, setState };
}

test('cardsAllowed: true for a version with no approval, no post and an item that is not locked', async () => {
  const { cardsAllowed } = await overlay();
  const s = allowedScenario();
  assert.equal(cardsAllowed(s.db, s.version), true);
  s.setState('rendered');
  assert.equal(cardsAllowed(s.db, s.version), true, 'a rendered, not yet approved video');
});

test('cardsAllowed: an item in an approved, scheduled, uploading or published state alone says no', async () => {
  const { cardsAllowed } = await overlay();
  for (const state of ['approved', 'scheduled', 'uploading', 'published']) {
    const s = allowedScenario();
    s.setState(state);
    assert.equal(cardsAllowed(s.db, s.version), false, state);
  }
});

test('cardsAllowed: an approval of this version that is not revoked alone says no; a revoked or rejected one does not', async () => {
  const { cardsAllowed } = await overlay();
  const s = allowedScenario();
  s.approval({ decision: 'rejected' });
  s.approval({ revokedAt: nowIso() });
  assert.equal(cardsAllowed(s.db, s.version), true, 'a rejection and a revoked approval do not count');
  s.approval();
  assert.equal(cardsAllowed(s.db, s.version), false);
});

test('cardsAllowed: a post of this version that is not cancelled alone says no', async () => {
  const { cardsAllowed } = await overlay();
  const cancelled = allowedScenario();
  cancelled.post('cancelled');
  assert.equal(cardsAllowed(cancelled.db, cancelled.version), true, 'a cancelled post does not count');
  for (const state of ['pending', 'scheduled', 'uploading', 'published', 'missed', 'needs_reconciliation']) {
    const s = allowedScenario();
    s.post(state);
    assert.equal(cardsAllowed(s.db, s.version), false, state);
  }
});

// ---- insertDrawState: one place decides whether cards are drawn (and so what the fingerprint holds) ----

const WITH_GEOMETRY = { meta_json: JSON.stringify({ joinedFrom: { engine: 'lines', segments: [{ takeId: 't', in: 0, out: 1, frames: 30, f0: 0, f1: 30, wordsIn: 0, wordsOut: 1 }], speed: 1, shifts: { t: 0 } } }) };
const NO_GEOMETRY = { meta_json: JSON.stringify({ joinedFrom: { engine: 'lines', tight: true, segments: [{ takeId: 't', in: 0, out: 1, frames: 30 }] } }) };

test('insertDrawState: switch OFF is null before anything is read (the code path is not entered)', async () => {
  const { insertDrawState } = await overlay();
  const s = scenario({ inserts: INSERTS, editorCards: false });
  assert.equal(insertDrawState({ db: null, settings: s.settings, version: null, pkg: s.pkg, clip: null }), null, 'no database, no version needed: nothing is touched');
});

test('insertDrawState: null with nothing drawable (none, 3D look, no text) or when the version is not allowed; else { v, geometry }', async () => {
  const { insertDrawState, INSERT_DRAW_VERSION } = await overlay();
  const on = scenario({ inserts: INSERTS, editorCards: true });
  const state = (s, clip) => insertDrawState({ db: s.db, settings: s.settings, version: s.version, pkg: s.pkg, clip });
  assert.deepEqual(state(on, NO_GEOMETRY), { v: INSERT_DRAW_VERSION, geometry: false });
  assert.deepEqual(state(on, WITH_GEOMETRY), { v: INSERT_DRAW_VERSION, geometry: true });
  assert.equal(typeof INSERT_DRAW_VERSION, 'number');
  assert.equal(state(scenario({ editorCards: true }), NO_GEOMETRY), null, 'no insert');
  const undrawn = scenario({ inserts: [{ ...INSERTS[0], look: '3d' }, { ...INSERTS[1], text: undefined }].map((i) => JSON.parse(JSON.stringify(i))), editorCards: true });
  assert.equal(state(undrawn, NO_GEOMETRY), null, 'only a text look with its text is drawn');
  on.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", on.item.id);
  assert.equal(state(on, WITH_GEOMETRY), null, 'an approved video never gets cards');
});

test('insertDrawState: a clip is looked up through the package when none is given', async () => {
  const { insertDrawState } = await overlay();
  const s = scenario({ inserts: INSERTS, editorCards: true });
  s.db.run("UPDATE assets SET meta_json = ? WHERE id = ?", WITH_GEOMETRY.meta_json, s.pkg.presenter.assetId);
  assert.deepEqual(insertDrawState({ db: s.db, settings: s.settings, version: s.version, pkg: s.pkg, clip: null }).geometry, true);
});

test('CK1/CK2/CK3: the key `inserts` is in the fingerprint only when cards are drawn; a version bump or a clip without geometry changes it', async () => {
  const { INSERT_DRAW_VERSION } = await overlay();
  const s = scenario({ inserts: INSERTS, editorCards: true });
  const args = [s.settings, null, s.pkg, null, null, null, false];
  const settingsOf = (insertDraw) => renderSettings(...args, insertDraw);
  assert.deepEqual(settingsOf(null), GOLDEN.withInserts.renderSettings.plain, 'null: byte-identical');
  assert.equal('inserts' in settingsOf(null), false);
  assert.deepEqual(settingsOf({ v: INSERT_DRAW_VERSION, geometry: true }).inserts, { v: INSERT_DRAW_VERSION, geometry: true });
  assert.notDeepEqual(settingsOf({ v: INSERT_DRAW_VERSION + 1, geometry: true }), settingsOf({ v: INSERT_DRAW_VERSION, geometry: true }), 'CK2: a bump changes the render settings');
  assert.notDeepEqual(settingsOf({ v: INSERT_DRAW_VERSION, geometry: false }), settingsOf({ v: INSERT_DRAW_VERSION, geometry: true }), 'CK3: no geometry is another key');
});

test('CK2: with the switch on, a render made without cards is not reused for a video with drawable inserts; with it off it is', async () => {
  const off = scenario({ inserts: INSERTS, editorCards: false });
  const before = renderFingerprints(off.db, off.settings, off.item.id);
  const file = path.join(os.tmpdir(), `insert-draw-${newId('f')}.mp4`);
  fs.writeFileSync(file, 'render');
  const seed = (s, fingerprint) => s.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?)", newId('rnd'), s.item.id, s.version.id, fingerprint, os.tmpdir(), file, JSON.stringify({ captionClearance: { status: 'measured' } }), nowIso());
  try {
    seed(off, before.measured);
    assert.equal(canReuseRender(off.db, off.settings, off.item.id), true, 'switch off: the old render stands in');
    const on = scenario({ inserts: INSERTS, editorCards: true });
    seed(on, before.measured);
    assert.equal(canReuseRender(on.db, on.settings, on.item.id), false, 'switch on: a render made before cards is made again');
    assert.notEqual(renderFingerprints(on.db, on.settings, on.item.id).measured, before.measured);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// ---- the cards themselves ----

const part = (takeId, a, b, f0) => ({ takeId, in: a, out: b, wordsIn: a, wordsOut: b, f0, f1: f0 + Math.round((b - a) * 30), frames: Math.round((b - a) * 30) });
const clipOf = (segments) => ({ meta_json: JSON.stringify({ joinedFrom: { engine: 'lines', speed: 1, shifts: { ast_take_a: 0, other: 0 }, segments } }) });
// The clip: take A 0-2 s, then another take 0-1 s, then take A 2-6 s. An insert over A's 1.5-3 s is in two runs (the other take is between).
const CLIP = clipOf([part('ast_take_a', 0, 2, 0), part('other', 0, 1, 0), part('ast_take_a', 2, 6, 60)]);
const word = (extra) => ({ takeId: 'ast_take_a', fromWord: 0, toWord: 3, from: 0, to: 1.1, look: 'text', by: 'owner', text: 'First', ...extra });
const CARD_INSERTS = [word({}), word({ fromWord: 8, toWord: 11, from: 1.5, to: 3, text: 'Second' })];
const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'insert-cards-'));

async function cards({ inserts = CARD_INSERTS, clip = CLIP, solid = null, splitWindows } = {}) {
  const { insertCards, insertCardBox } = await overlay();
  const s = scenario({ inserts, editorCards: true });
  const dir = dirOf();
  const notes = [];
  const box = insertCardBox({ safeTop: 220, headTopY: 745 });
  const result = await insertCards({ pkg: s.pkg, clip, box, dir, settings: withCardStyle(s.settings, s.pkg), solid, splitWindows, log: (line) => notes.push(line) });
  return { ...result, dir, logged: notes, box };
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('insertCards: one overlay per run, its frames exact (half a frame early, never before 0), no fade; a run in two pieces shares its picture', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const { overlays, dir } = await cards({ solid: INSERT_CARD_COLOR });
  try {
    assert.equal(overlays.length, 3, 'the first insert in one run, the second in two (the other take lies between)');
    const [a, b, c] = overlays;
    assert.deepEqual([a.start, a.end], [0, 33 / 30], 'an insert on frame 0 never gets a negative start');
    assert.ok(near(b.start, 44.5 / 30) && near(b.end, (44.5 + 15) / 30), `[${b.start}, ${b.end}]`);
    assert.ok(near(c.start, 89.5 / 30) && near(c.end, (89.5 + 30) / 30), `[${c.start}, ${c.end}]`);
    assert.equal(overlays.every((o) => o.fadeIn === false), true, 'a fade would break the colour check');
    assert.equal(b.file, c.file, 'both runs of one insert share its picture');
    assert.notEqual(a.file, b.file);
    for (const o of overlays) assert.ok(fs.existsSync(o.file), o.file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('insertCards: the test card is the flat colour exactly in the box; the real card is the pop-up\'s floating card around it', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const flat = await cards({ solid: INSERT_CARD_COLOR });
  const real = await cards();
  try {
    assert.deepEqual([flat.overlays[0].x, flat.overlays[0].y], [flat.box.x, flat.box.y], 'the flat card is the box itself');
    const pad = 28;
    assert.deepEqual([real.overlays[0].x, real.overlays[0].y], [flat.box.x - pad, flat.box.y - pad], 'the real card has the floating card\'s soft shadow around the box');
    const pixel = async (file, x, y) => {
      const out = `${file}.raw`;
      await ffmpeg(['-y', '-i', file, '-vf', `crop=1:1:${x}:${y}`, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', out]);
      return [...fs.readFileSync(out)];
    };
    assert.deepEqual(await pixel(flat.overlays[0].file, Math.round(flat.box.w / 2), Math.round(flat.box.h / 2)), [...INSERT_CARD_COLOR], 'the middle of the flat card');
    const png = fs.readFileSync(real.overlays[0].file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [real.box.w + 2 * pad, real.box.h + 2 * pad], 'the picture is the box and its shadow');
  } finally {
    fs.rmSync(flat.dir, { recursive: true, force: true });
    fs.rmSync(real.dir, { recursive: true, force: true });
  }
});

test('insertCards: a clip without cut geometry draws nothing and says so, once for each insert', async () => {
  const noGeometry = { meta_json: JSON.stringify({ joinedFrom: { engine: 'lines', tight: true, segments: [{ takeId: 'ast_take_a', in: 0, out: 6, frames: 180 }] } }) };
  const { overlays, logged, notes, dir } = await cards({ clip: noGeometry });
  try {
    assert.deepEqual(overlays, []);
    assert.equal(notes.length, CARD_INSERTS.length);
    assert.deepEqual(logged, notes, 'the same lines go to the render log');
    assert.match(notes[0], /^insert skipped: this clip has no cut geometry \(it was made before cards were supported\) \(Insert 1\)$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('insertCards: an insert with no word left in the video draws nothing and says so; the others are still drawn', async () => {
  const { overlays, notes, dir } = await cards({ inserts: [word({ takeId: 'gone' }), word({ fromWord: 8, toWord: 11, from: 3, to: 4, text: 'Second' })] });
  try {
    assert.equal(overlays.length, 1);
    assert.deepEqual(notes, ['insert skipped: no word of it is left in the video (Insert 1)']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('insertCards: a look other than text is skipped with a note, never drawn blank', async () => {
  const { overlays, notes, dir } = await cards({ inserts: [word({ look: '3d' }), word({ fromWord: 8, toWord: 11, from: 3, to: 4, text: 'Second' })] });
  try {
    assert.equal(overlays.length, 1, 'only the text insert');
    assert.deepEqual(notes, ['insert skipped: the 3d look is not drawn yet (Insert 1)']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('skippedInserts: a split layout has no overlays; each text insert is named, others are not', async () => {
  const { skippedInserts } = await overlay();
  const pkg = { editSettings: { inserts: [word({}), word({ look: 'paper' }), word({ fromWord: 8, text: 'Third' })] } };
  assert.deepEqual(skippedInserts(pkg, 'split layout'), ['insert skipped: split layout (Insert 1)', 'insert skipped: split layout (Insert 3)']);
  assert.deepEqual(skippedInserts({}, 'split layout'), []);
});

// ---- the order: the card goes on top of the hook box ----

test('the cards are pushed into faceOverlays after the hook box, the pop-ups and the moves, and after the box is known', () => {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'media', 'render.js'), 'utf8');
  const at = (needle) => {
    const i = src.indexOf(needle);
    assert.ok(i >= 0, `render.js has ${needle}`);
    return i;
  };
  const hook = at('const hook = hookBoxSvg(hookLine, hookRoom(settings, headTopY));');
  const hookPush = at("faceOverlays.push({ file, x: (1080 - hook.w) / 2, y: row");
  const pops = at('faceOverlays.push({ sequence: { pattern: `beat_${n}_%02d.png` }');
  const moves = at('for (const o of moveOvs) faceOverlays.push(o);');
  const cardsAt = at('insertCards(');
  const compose = at("stage('compose'");
  assert.ok(hook < hookPush && hookPush < pops && pops < moves && moves < cardsAt && cardsAt < compose, `order: hook ${hookPush}, pop-ups ${pops}, moves ${moves}, cards ${cardsAt}, compose ${compose}`);
  assert.ok(at('const headTopY') < cardsAt, 'the box needs the head position');
  assert.match(src, /const zone = insertCardBox\(\{ safeTop: sa\.top, headTopY, least: his\.above\.zone \|\| undefined \}\);/, 'the pop-ups and the cards use one zone formula');
});

test('composeFace draws overlays in list order: a card at the end lies over the hook box (what the order guard protects)', async () => {
  const { insertCardBox } = await overlay();
  const box = insertCardBox({ safeTop: 220, headTopY: 745 });
  const hookBox = { x: (1080 - 800) / 2, y: 220 + 70, w: 800, h: 120 };
  const covers = hookBox.x < box.x + box.w && box.x < hookBox.x + hookBox.w && hookBox.y < box.y + box.h && box.y < hookBox.y + hookBox.h;
  assert.equal(covers, true, 'the hook box sits inside the card box (the hook scene draws it at safeArea.top + 70), so the card must come after it');
  const split = fs.readFileSync(path.join(here, '..', 'src', 'media', 'split.js'), 'utf8');
  assert.match(split, /ordered = depth \? \[\.\.\.behind, \.\.\.overlays\.filter\(\(o\) => o\.layer !== 'behind'\)\] : overlays;/, 'the front layer keeps the list order');
});

test('a section render obeys the same gate: the clip it draws is the window clip it is handed', () => {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'media', 'render.js'), 'utf8');
  assert.match(src, /insertDrawState\(\{ db, settings, version, pkg, clip: presenterOverride \}\)/);
  assert.match(src, /insertDrawState\(\{ db, settings, version, pkg, clip: null \}\)/);
});

// ---- no import cycle; the one test seam ----

test('LOCKED_STATES lives in its own module, render.js re-exports that same set, and insert-overlay.js does not import render.js', async () => {
  const { LOCKED_STATES } = await import('../src/media/locked-states.js');
  const render = await import('../src/media/render.js');
  assert.equal(render.LOCKED_STATES, LOCKED_STATES, 'one set, two names');
  assert.deepEqual([...LOCKED_STATES].sort(), ['approved', 'published', 'scheduled', 'uploading']);
  const source = fs.readFileSync(path.join(here, '..', 'src', 'media', 'insert-overlay.js'), 'utf8');
  assert.equal(/from '\.\/render\.js'/.test(source), false, 'no cycle');
});

const sourceFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : /\.(js|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));

test('the solid-card test seam: only "1" turns it on, one place in src reads it, and unset the card is the real card', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { INSERT_CARD_COLOR, solidTestCard } = await overlay();
  assert.equal(solidTestCard({}), null, 'unset');
  assert.equal(solidTestCard({ ASM_TEST_INSERT_CARD_SOLID: '0' }), null);
  assert.equal(solidTestCard({ ASM_TEST_INSERT_CARD_SOLID: 'true' }), null);
  assert.deepEqual(solidTestCard({ ASM_TEST_INSERT_CARD_SOLID: '1' }), INSERT_CARD_COLOR);
  const readers = sourceFiles(path.join(here, '..', 'src')).filter((file) => fs.readFileSync(file, 'utf8').includes('ASM_TEST_INSERT_CARD_SOLID'));
  assert.deepEqual(readers.map((file) => path.basename(file)), ['insert-overlay.js'], 'named in exactly one place');
  const render = fs.readFileSync(path.join(here, '..', 'src', 'media', 'render.js'), 'utf8');
  assert.match(render, /solid: solidTestCard\(\)/, 'render.js asks that one place');
  const real = await cards({ solid: solidTestCard({}) });
  try {
    const png = fs.readFileSync(real.overlays[0].file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [real.box.w + 56, real.box.h + 56], 'unset: the picture is the real card and its shadow, not the flat box');
  } finally {
    fs.rmSync(real.dir, { recursive: true, force: true });
  }
});

// ---- the render says which cards it drew (the Edit screen's "not in the approved video" count reads it) ----

test('insertCards: `drawn` names each insert that got an overlay, once; an insert it skipped is not in it', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const some = await cards({ solid: INSERT_CARD_COLOR });
  const gone = await cards({ solid: INSERT_CARD_COLOR, inserts: [...CARD_INSERTS, word({ fromWord: 30, toWord: 32, from: 9, to: 10, text: 'No piece' })] });
  try {
    assert.deepEqual(some.drawn, [{ takeId: 'ast_take_a', fromWord: 0, at: 0 }, { takeId: 'ast_take_a', fromWord: 8, at: 1.5 }], 'the second insert is in two runs but named once, with the second it first shows');
    assert.deepEqual(gone.drawn, some.drawn, 'an insert with no word left in the video is not named');
    assert.deepEqual((await cards({ clip: { meta_json: '{}' } })).drawn, [], 'a clip without cut geometry draws and names none');
  } finally {
    fs.rmSync(some.dir, { recursive: true, force: true });
    fs.rmSync(gone.dir, { recursive: true, force: true });
  }
});

// ---- review fix 1: a card on a split-layout stretch is covered by the split picture, so it is neither drawn nor recorded ----

test('insertCards: an insert wholly inside a split window (a split scene, or the cold open) is skipped with a note and is not in `drawn`', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  // The first insert is frames 0-33; the second is frames 45-60 and 90-120. Seconds on the output clock: 0-1.5 s = frames 0-45.
  const r = await cards({ solid: INSERT_CARD_COLOR, splitWindows: [[0, 1.5]] });
  try {
    assert.equal(r.overlays.length, 2, 'only the two runs of the second insert');
    assert.deepEqual(r.drawn, [{ takeId: 'ast_take_a', fromWord: 8, at: 1.5 }], 'the covered insert is not recorded as drawn');
    assert.deepEqual(r.notes, ['insert skipped: split layout (Insert 1)']);
    assert.deepEqual(r.logged, r.notes, 'the same line goes to the render log');
  } finally {
    fs.rmSync(r.dir, { recursive: true, force: true });
  }
});

test('insertCards: a run partly inside a split window is drawn only on the frames outside it; a run on the full layout is as before', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const r = await cards({ solid: INSERT_CARD_COLOR, splitWindows: [[1, 2]] }); // frames 30-60 are split
  try {
    assert.equal(r.overlays.length, 2, 'insert 1 (frames 0-30 left), insert 2: its run 45-60 is covered, its run 90-120 is drawn');
    const [a, b] = r.overlays;
    assert.equal(a.start, 0, 'insert 1 starts on frame 0');
    assert.ok(near(a.end - a.start, 30 / 30), `insert 1 ends where the split begins: ${a.end - a.start}`);
    assert.ok(near(b.start, 89.5 / 30) && near(b.end - b.start, 30 / 30), 'the run on the full layout is unchanged');
    assert.deepEqual(r.drawn, [{ takeId: 'ast_take_a', fromWord: 0, at: 0 }, { takeId: 'ast_take_a', fromWord: 8, at: 3 }], 'the second it first shows: insert 2 only after the split');
    assert.deepEqual(r.notes, [], 'a card still shown somewhere is not a skipped one');
  } finally {
    fs.rmSync(r.dir, { recursive: true, force: true });
  }
});

test('guard (green before and after) insertCards: no split window (an empty list, or none given) changes nothing', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const a = await cards({ solid: INSERT_CARD_COLOR });
  const b = await cards({ solid: INSERT_CARD_COLOR, splitWindows: [] });
  try {
    assert.equal(a.overlays.length, 3);
    assert.deepEqual(b.overlays.map(({ file, ...o }) => o), a.overlays.map(({ file, ...o }) => o));
    assert.deepEqual(b.drawn, a.drawn);
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
    fs.rmSync(b.dir, { recursive: true, force: true });
  }
});

test('the render passes the split windows (the cold open and each split scene) to insertCards', () => {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'media', 'render.js'), 'utf8');
  assert.match(src, /await insertCards\(\{.*, splitWindows, log \}\)/);
});

// ---- review fix 2: the log's "Insert n" is the number the Edit screen shows (counted per take) ----

const B_INSERT = (extra) => word({ takeId: 'other', fromWord: 0, toWord: 3, from: 0, to: 0.9, text: 'Take B', ...extra });

test('skippedInserts: "Insert n" counts per take, as the Edit screen does', async () => {
  const { skippedInserts } = await overlay();
  const pkg = { editSettings: { inserts: [word({}), B_INSERT(), word({ fromWord: 8, toWord: 11, from: 1.5, to: 3, text: 'Third' })] } };
  assert.deepEqual(skippedInserts(pkg, 'split layout'), [
    'insert skipped: split layout (Insert 1)', 'insert skipped: split layout (Insert 1)', 'insert skipped: split layout (Insert 2)'
  ]);
});

test('insertCards: its notes use the per-take number too, and two takes\' cards never share a picture file', async () => {
  const { INSERT_CARD_COLOR } = await overlay();
  const inserts = [word({}), B_INSERT({ look: '3d' }), word({ fromWord: 8, toWord: 11, from: 1.5, to: 3, look: '3d' })];
  const skipped = await cards({ inserts });
  const both = await cards({ solid: INSERT_CARD_COLOR, inserts: [word({}), B_INSERT()] });
  try {
    assert.deepEqual(skipped.notes, ['insert skipped: the 3d look is not drawn yet (Insert 1)', 'insert skipped: the 3d look is not drawn yet (Insert 2)'], 'take B\'s first insert is Insert 1 of its take');
    assert.equal(both.overlays.length, 2);
    assert.notEqual(both.overlays[0].file, both.overlays[1].file, 'each insert has its own picture');
  } finally {
    fs.rmSync(skipped.dir, { recursive: true, force: true });
    fs.rmSync(both.dir, { recursive: true, force: true });
  }
});

test('the render writes the drawn cards into its timings only when it draws cards (so every other render keeps its record as before)', () => {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'media', 'render.js'), 'utf8');
  assert.match(src, /const drawnCards = \[\];/);
  assert.match(src, /drawnCards\.push\(\.\.\.cards\.drawn\)/);
  assert.match(src, /\.\.\.\(insertDraw \? \{ insertCards: drawnCards \} : \{\}\)/);
  assert.equal((src.match(/insertCards: drawnCards/g) ?? []).length, 1, 'written in one place');
});

test('insertCards: his own file over his words is drawn elsewhere (over-draw.js), so nothing is said about it here', async () => {
  const file = { takeId: 'ast_take_a', fromWord: 14, toWord: 16, from: 3.2, to: 4.6, look: 'file', by: 'owner', file: { assetId: 'ast_x', start: 0, place: 'full' } };
  const { overlays, logged, dir } = await cards({ inserts: [CARD_INSERTS[0], file] });
  assert.equal(overlays.length, 1);
  assert.deepEqual(logged.filter((line) => /skipped/.test(line)), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
