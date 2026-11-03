// Cold open: a real clip plays in the clip half during the first 1–3 seconds of a face-first video
// while the hook line is spoken. AI clips are never allowed; the phone cannot write this field.
// Unit: coldOpenOptions, suggestColdOpen, resolveColdOpen, coldOpenDuration (all in cold-open.js)
// Phone block: PUT /api/content/:id/cold-open is laptop-only
// API: setColdOpen — saves scene id, handles null (off) and 'auto' (remove field)
// Render: timings.coldOpen recorded when a cold open is resolved
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { phoneBlocked } from '../src/web/phone.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

/** The mean colour of a 16 px square of `file` at time `t`. */
async function rgbAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${t}-${x}-${y}.rgb`);
  await ffmpeg(['-y', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x - 8}:${y - 8},format=rgb24`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < b.length; i += 3) s += b[i];
    return Math.round(s / (b.length / 3));
  });
}

// ─── helpers for pure-function tests ────────────────────────────────────────

const scene = (id, role, brollKind = null, brollExtra = {}) => ({
  id, role, narration: `Narration for scene ${id}.`,
  broll: brollKind ? { kind: brollKind, assetId: `ast_${id}`, ...brollExtra } : undefined,
});
const pkgWith = (scenes, extra = {}) => ({ scenes, ...extra });

// ─── coldOpenOptions ─────────────────────────────────────────────────────────

test('coldOpenOptions: the hook scene (index 0) is never in the options', async () => {
  const { coldOpenOptions } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', 'stock'), scene('sc2', 'point', 'stock')]);
  const opts = coldOpenOptions(pkg);
  assert.ok(!opts.find((o) => o.sceneId === 'hook'), 'hook excluded');
  assert.ok(opts.find((o) => o.sceneId === 'sc2'), 'body scene included');
});

test('coldOpenOptions: AI clips are never eligible', async () => {
  const { coldOpenOptions } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([
    scene('hook', 'hook', null),
    scene('ai_sc', 'point', 'ai', { prompt: 'test' }),
    scene('stock_sc', 'point', 'stock'),
  ]);
  const opts = coldOpenOptions(pkg);
  assert.ok(!opts.find((o) => o.sceneId === 'ai_sc'), 'AI scene excluded');
  assert.ok(opts.find((o) => o.sceneId === 'stock_sc'), 'stock scene included');
});

test('coldOpenOptions: only moving real footage with its file: his screen recording and stock clips', async () => {
  const { coldOpenOptions } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([
    scene('hook', 'hook', null),
    scene('page_sc', 'point', 'page', { page: { marks: [{ text: 'test', word: 'scene', color: 'yellow' }], stamps: [], sourceLabel: 'Test' } }),
    scene('motion_sc', 'point', 'motion', { motion: { kind: 'date', word: 'scene', date: '2025-01-01', label: 'Start', note: null } }),
    scene('rec_sc', 'point', 'recording'),
    scene('stock_sc', 'point', 'stock'),
    { id: 'nofile', role: 'point', narration: 'x', broll: { kind: 'stock' } },
  ]);
  // A page or motion card in the clip half showed a black half (no renderer there yet, 23 Oct review).
  assert.deepEqual(coldOpenOptions(pkg).map((o) => o.sceneId), ['rec_sc', 'stock_sc']);
});

test('coldOpenOptions: visual broll (animated card, face-only) is not eligible', async () => {
  const { coldOpenOptions } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([
    scene('hook', 'hook', null),
    scene('vis_sc', 'point', 'visual'),
    scene('stock_sc', 'point', 'stock'),
  ]);
  const opts = coldOpenOptions(pkg);
  assert.ok(!opts.find((o) => o.sceneId === 'vis_sc'), 'visual excluded');
  assert.ok(opts.find((o) => o.sceneId === 'stock_sc'), 'stock included');
});

test('coldOpenOptions: scenes with no broll are not eligible', async () => {
  const { coldOpenOptions } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([
    scene('hook', 'hook', null),
    scene('no_broll', 'point', null),
    scene('stock_sc', 'point', 'stock'),
  ]);
  const opts = coldOpenOptions(pkg);
  assert.ok(!opts.find((o) => o.sceneId === 'no_broll'), 'no-broll scene excluded');
  assert.equal(opts.length, 1);
});

// ─── suggestColdOpen ──────────────────────────────────────────────────────────

test('suggestColdOpen: his screen recording (the real demo) before a stock clip', async () => {
  const { suggestColdOpen } = await import('../src/content/cold-open.js');
  const all = pkgWith([
    scene('hook', 'hook', null),
    scene('stock_sc', 'point', 'stock'),
    scene('page_sc', 'point', 'page', { page: { marks: [{ text: 'line', word: 'scene', color: 'yellow' }], stamps: [], sourceLabel: 'S' } }),
    scene('rec_sc', 'point', 'recording'),
  ]);
  assert.equal(suggestColdOpen(all)?.sceneId, 'rec_sc', 'the recording wins');
  const stockOnly = pkgWith([scene('hook', 'hook', null), scene('stock_sc', 'point', 'stock')]);
  assert.equal(suggestColdOpen(stockOnly)?.sceneId, 'stock_sc');
});

test('suggestColdOpen: returns null when there are no eligible scenes', async () => {
  const { suggestColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('ai_sc', 'point', 'ai', { prompt: 'test' })]);
  assert.equal(suggestColdOpen(pkg), null);
});

// ─── resolveColdOpen ──────────────────────────────────────────────────────────

test('resolveColdOpen: null means explicitly off — always returns null', async () => {
  const { resolveColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('sc2', 'point', 'stock')], { coldOpen: null });
  assert.equal(resolveColdOpen(pkg, {}), null);
  assert.equal(resolveColdOpen(pkg, { production: { coldOpen: 'auto' } }), null, 'settings auto cannot override explicit null');
});

test('resolveColdOpen: explicit sceneId that is still eligible — returns that option', async () => {
  const { resolveColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('sc2', 'point', 'stock')], { coldOpen: { sceneId: 'sc2' } });
  const r = resolveColdOpen(pkg, {});
  assert.equal(r?.sceneId, 'sc2');
});

test('resolveColdOpen: explicit sceneId that was removed from the video — returns null', async () => {
  const { resolveColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('sc2', 'point', 'stock')], { coldOpen: { sceneId: 'sc_gone' } });
  assert.equal(resolveColdOpen(pkg, {}), null);
});

test('resolveColdOpen: explicit sceneId whose broll became AI — returns null (AI never in cold open)', async () => {
  const { resolveColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('sc2', 'point', 'ai', { prompt: 'test' })], { coldOpen: { sceneId: 'sc2' } });
  assert.equal(resolveColdOpen(pkg, {}), null, 'AI scene is not eligible');
});

test('resolveColdOpen: undefined (auto) uses suggestion; settings off returns null', async () => {
  const { resolveColdOpen } = await import('../src/content/cold-open.js');
  const pkg = pkgWith([scene('hook', 'hook', null), scene('sc2', 'point', 'stock')]);
  assert.equal(resolveColdOpen(pkg, { production: { coldOpen: 'auto' } })?.sceneId, 'sc2', 'auto returns suggestion');
  assert.equal(resolveColdOpen(pkg, {})?.sceneId, 'sc2', 'missing production.coldOpen defaults to auto');
  assert.equal(resolveColdOpen(pkg, { production: { coldOpen: 'off' } }), null, 'settings off = no cold open');
});

// ─── coldOpenDuration ─────────────────────────────────────────────────────────

test('coldOpenDuration: estimated at WORDS_PER_SECOND when no word times given', async () => {
  const { coldOpenDuration, WORDS_PER_SECOND } = await import('../src/content/cold-open.js');
  // "First sentence here." = 3 words → 3 / 2.6 ≈ 1.15s
  const d = coldOpenDuration('First sentence here. Rest of narration goes on.', null, 10);
  const expected = 3 / WORDS_PER_SECOND;
  assert.ok(Math.abs(d - expected) < 0.02, `got ${d.toFixed(3)}, expected ~${expected.toFixed(3)}`);
});

test('coldOpenDuration: clamped to COLD_OPEN_MIN_S (1.0s) for very short sentences', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  // "Ok." = 1 word → 1/2.6 ≈ 0.38s → clamped to 1.0
  const d = coldOpenDuration('Ok. And a lot more stuff.', null, 10);
  assert.equal(d, 1.0);
});

test('coldOpenDuration: clamped to COLD_OPEN_MAX_S (3.0s) for long sentences', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  // 20-word first sentence → 20/2.6 ≈ 7.7s → clamped to 3.0
  const d = coldOpenDuration('One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty. More.', null, 10);
  assert.equal(d, 3.0);
});

test('coldOpenDuration: clamped to hookDuration when hook is shorter than estimate', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  // 4 words → 4/2.6 ≈ 1.54s; hookDuration = 1.2 → clamped to 1.2
  const d = coldOpenDuration('Just four words here. More stuff follows.', null, 1.2);
  assert.equal(d, 1.2);
});

test('coldOpenDuration: uses measured word timestamps when available', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  // "Yeh dekhna hoga." = 3 words. Word times: each 0.4s → 3rd word ends at 0.8+0.4 = 1.2s.
  // This is above 1.0s (min) so it is not clamped — it proves timestamps are used, not the estimate.
  const wordTimes = [
    { start: 0, duration: 0.4 },
    { start: 0.4, duration: 0.4 },
    { start: 0.8, duration: 0.4 }, // 3rd word of the sentence
    { start: 1.2, duration: 0.4 }, // 4th word (next sentence)
  ];
  const d = coldOpenDuration('Yeh dekhna hoga. Aur baaki bhi karna hai.', wordTimes, 10);
  // min(sentenceWords-1, times.length-1) = min(2, 3) = 2 → wordTimes[2] → start 0.8 + duration 0.4 = 1.2
  assert.ok(Math.abs(d - 1.2) < 0.02, `got ${d.toFixed(3)}, expected 1.2`);
  // Contrast with the estimate alone: 3 / 2.6 ≈ 1.15 → these differ enough to confirm timestamps are used.
  const estimated = coldOpenDuration('Yeh dekhna hoga. Aur baaki bhi karna hai.', null, 10);
  assert.ok(Math.abs(estimated - 3 / 2.6) < 0.02, `estimate sanity check: got ${estimated.toFixed(3)}`);
});

test('coldOpenDuration: never longer than its hook; a hook under 1 s gets none (it would push every later clip late)', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  assert.equal(coldOpenDuration('Ok. And more.', null, 0.8), 0, 'too short for a cold open');
  assert.equal(coldOpenDuration('Ok. And more.', null, 1.1), 1.0);
  assert.equal(coldOpenDuration('One two three four five six seven eight nine ten.', null, 2.4), 2.4, 'capped at the hook');
});

test('coldOpenDuration: ends at the real end of the sentence\'s last word; "3.8" does not end the sentence', async () => {
  const { coldOpenDuration } = await import('../src/content/cold-open.js');
  const words = [{ text: 'Gemini', start: 0.1, end: 0.5 }, { text: '3.8', start: 0.55, end: 1.1 }, { text: 'aa', start: 1.15, end: 1.3 }, { text: 'gaya.', start: 1.35, end: 1.9 }, { text: 'Dekho', start: 2.3, end: 2.6 }];
  assert.equal(coldOpenDuration('Gemini 3.8 aa gaya. Dekho kya kar sakta hai.', words, 6), 1.9);
});

test('coldOpenFrom: a stock clip from its start; a screen recording from the end of what its point shows, never a part the edit cut', async () => {
  const { coldOpenFrom } = await import('../src/media/render.js');
  assert.equal(coldOpenFrom('stock', { clipStart: 0, factor: 3, duration: 8 }, 2), 0);
  // A 60 s recording on an 8 s point at 3x shows file seconds 0–24: the cold open plays 21–23, not 56–58.
  assert.equal(coldOpenFrom('recording', { clipStart: 0, factor: 3, duration: 8 }, 2), 21);
  // Trimmed to 5–8 s: a 2.5 s cold open cannot end a second early, so it starts where the point does.
  assert.equal(coldOpenFrom('recording', { clipStart: 5, factor: 1, duration: 3 }, 2.5), 5);
  assert.equal(coldOpenFrom('recording', null, 2), 0, 'no plan: from the start, which the edit shows');
});

test('coldOpenFrom with a time map: ends where the last action ends, not on a closing spinner', async () => {
  const { coldOpenFrom } = await import('../src/media/render.js');
  // Shows file 0–20 s; the result appears at 12–14 s, then a spinner (busy) to the end.
  const plan = { clipStart: 0, factor: 2.5, duration: 8, timeMap: [{ a: 0, b: 20, s: 2.5, o: 0 }], sourceSpan: 20 };
  const activity = [[0, 3, 'active'], [3, 12, 'idle'], [12, 14, 'active'], [14, 20, 'busy']];
  assert.equal(coldOpenFrom('recording', plan, 2, activity), 12, 'the 2 s before the last action ends');
  // Without the scan's activity (or without a time map) it is as before.
  assert.equal(coldOpenFrom('recording', plan, 2), 17);
  assert.equal(coldOpenFrom('recording', { clipStart: 0, factor: 2.5, duration: 8 }, 2, activity), 17);
});

test('setColdOpen: the choice already saved makes no new version (an approval stays, nothing renders again)', async () => {
  const { setColdOpen } = await import('../src/web/api-cold-open.js');
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb('co-same');
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const base = packageFromIdea(idea, settings);
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, base, { createdBy: 'template' });
    const before = currentVersion(db, item.id).version_no;
    assert.deepEqual(setColdOpen(db, settings, item.id, { sceneId: 'auto' }), { unchanged: true }, 'auto is already the state');
    setColdOpen(db, settings, item.id, { sceneId: null });
    assert.deepEqual(setColdOpen(db, settings, item.id, { sceneId: null }), { unchanged: true }, 'off twice');
    assert.equal(currentVersion(db, item.id).version_no, before + 1, 'only the real change made a version');
  } finally {
    db.close();
  }
});

// ─── phone block ─────────────────────────────────────────────────────────────

test('PUT /api/content/:id/cold-open is blocked from the phone; GET is allowed', () => {
  assert.equal(phoneBlocked('PUT', '/api/content/cnt_abc/cold-open'), true, 'PUT blocked');
  assert.equal(phoneBlocked('POST', '/api/content/cnt_abc/cold-open'), true, 'POST blocked');
  assert.equal(phoneBlocked('DELETE', '/api/content/cnt_abc/cold-open'), true, 'DELETE is a write: blocked too');
  assert.equal(phoneBlocked('GET', '/api/content/cnt_abc/cold-open'), false, 'GET allowed');
  assert.equal(phoneBlocked('HEAD', '/api/content/cnt_abc/cold-open'), false, 'HEAD allowed');
});

// ─── setColdOpen (API handler helper) ────────────────────────────────────────

test('setColdOpen: saves the chosen sceneId, creates a new version', async () => {
  const { setColdOpen } = await import('../src/web/api-cold-open.js');
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb('co-set');
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const base = packageFromIdea(idea, settings);
    const stockScene = base.scenes[1];
    const pkg = { ...base, scenes: base.scenes.map((s) => s.id === stockScene.id ? { ...s, broll: { kind: 'stock', assetId: 'ast_test' } } : s) };
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    const before = currentVersion(db, item.id).version_no;
    const r = setColdOpen(db, settings, item.id, { sceneId: stockScene.id });
    assert.ok(!r.error, JSON.stringify(r));
    const v = currentVersion(db, item.id);
    assert.equal(v.version_no, before + 1, 'a new version was created');
    assert.deepEqual(v.package.coldOpen, { sceneId: stockScene.id });
  } finally {
    db.close();
  }
});

test('setColdOpen: sceneId null turns cold open off (pkg.coldOpen = null)', async () => {
  const { setColdOpen } = await import('../src/web/api-cold-open.js');
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb('co-off');
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const base = packageFromIdea(idea, settings);
    const stockScene = base.scenes[1];
    const pkg = { ...base, scenes: base.scenes.map((s) => s.id === stockScene.id ? { ...s, broll: { kind: 'stock', assetId: 'ast_test' } } : s), coldOpen: { sceneId: stockScene.id } };
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    const r = setColdOpen(db, settings, item.id, { sceneId: null });
    assert.ok(!r.error);
    assert.equal(currentVersion(db, item.id).package.coldOpen, null, 'null = explicitly off');
  } finally {
    db.close();
  }
});

test('setColdOpen: sceneId "auto" removes the coldOpen field (back to auto mode)', async () => {
  const { setColdOpen } = await import('../src/web/api-cold-open.js');
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb('co-auto');
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const base = packageFromIdea(idea, settings);
    const pkg = { ...base, coldOpen: null };
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    const r = setColdOpen(db, settings, item.id, { sceneId: 'auto' });
    assert.ok(!r.error);
    const v = currentVersion(db, item.id);
    assert.ok(!('coldOpen' in v.package), 'coldOpen field absent means auto');
  } finally {
    db.close();
  }
});

test('setColdOpen: an AI scene is refused (must throw)', async () => {
  const { setColdOpen } = await import('../src/web/api-cold-open.js');
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb('co-ai');
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const base = packageFromIdea(idea, settings);
    const aiScene = base.scenes[1];
    const pkg = {
      ...base,
      // assetId omitted (not yet generated): the broll schema allows that for AI clips.
      scenes: base.scenes.map((s) => s.id === aiScene.id ? { ...s, broll: { kind: 'ai', prompt: 'a short prompt for testing' } } : s),
      disclosures: { ...base.disclosures, syntheticVideo: true },
    };
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    assert.throws(() => setColdOpen(db, settings, item.id, { sceneId: aiScene.id }), /cannot open the video.*stock clip or your screen recording/, 'AI scene is refused, saying what can open it');
  } finally {
    db.close();
  }
});

// ─── render: timings.coldOpen ─────────────────────────────────────────────────

/**
 * Render a face-first video (a 5 s camera clip) whose point 2 has a bright green clip saved as a stock clip, chosen
 * as the cold open; the clip's file is of `fileKind`. Returns the render row, its timings and what was made.
 */
async function renderWithColdOpen(db, settings, fileKind) {
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { renderContent } = await import('../src/media/render.js');
  const { applyPresenter, setBroll } = await import('../src/content/presenter.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { newId, nowIso, sha256File } = await import('../src/core/util.js');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const addAsset = async (kind, file) => {
    const id = newId('ast');
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, voice_consent, illustrative, privacy_checked, content_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'owned', 1, 0, 1, ?, ?)`,
      id, kind, file, path.basename(file), await sha256File(file), 'user_upload', '', '', null, nowIso(),
    );
    return id;
  };
  // A dark grey camera clip (your face) with a sine-wave audio track.
  const cam = path.join(paths.uploads, `cam-${Date.now()}.mp4`);
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x303840:s=720x1280:r=30:d=5',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=5',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', '-shortest', cam]);
  // A bright green clip.
  const clip = path.join(paths.uploads, `clip-${Date.now()}.mp4`);
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x00ee00:s=720x1280:r=24:d=3', '-pix_fmt', 'yuv420p', clip]);
  const camId = await addAsset('presenter_video', cam);
  const clipId = await addAsset(fileKind, clip);
  const idea = getIdea('counter-arguments');
  const base = packageFromIdea(idea, settings);
  // Camera presenter → sceneLayouts will give scene[1] (stock) layout 'split' → mixed layout.
  let pkg = applyPresenter(base, { mode: 'camera', assetId: camId, focusY: 0.4 });
  pkg = setBroll(pkg, pkg.scenes[1].id, { kind: 'stock', assetId: clipId });
  const stockSceneId = pkg.scenes[1].id;
  // Explicitly choose the stock scene as cold open.
  pkg = { ...pkg, coldOpen: { sceneId: stockSceneId } };
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, pkg, { createdBy: 'template' });
  await renderContent({ db, secrets: null, settings, contentId: item.id });
  const r = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id);
  return { r, t: r ? JSON.parse(r.timings_json) : null, item, stockSceneId };
}

const renderSettingsFor = (db) => settingsFor(db, { production: { motion: 'none' }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });

test('an AI clip saved as a stock clip never opens the video (the file kind decides, not the label)', { skip: noFfmpeg, timeout: 480_000 }, async () => {
  const db = freshDb('co-render-ai');
  try {
    const { r, t } = await renderWithColdOpen(db, renderSettingsFor(db), 'ai_video');
    assert.ok(r, 'the video still renders');
    assert.equal(t.coldOpen, undefined, 'no cold open from an AI file');
    assert.equal(t.retention.coldOpen, false);
  } finally {
    db.close();
  }
});

test('renders a mixed face-first video with cold open: timings.coldOpen records start, end, sceneId', { skip: noFfmpeg, timeout: 480_000 }, async () => {
  const db = freshDb('co-render');
  try {
    const settings = renderSettingsFor(db);
    const { r, t, item, stockSceneId } = await renderWithColdOpen(db, settings, 'stock_video');
    assert.ok(r, 'render succeeded');
    assert.ok(t.coldOpen, `timings.coldOpen must be set; got: ${JSON.stringify(t.coldOpen)}`);
    assert.equal(t.coldOpen.sceneId, stockSceneId, 'coldOpen.sceneId matches the chosen scene');
    assert.ok(typeof t.coldOpen.start === 'number', 'coldOpen.start is a number');
    assert.ok(typeof t.coldOpen.end === 'number', 'coldOpen.end is a number');
    assert.ok(t.coldOpen.end > t.coldOpen.start, 'coldOpen.end > start');
    assert.equal(t.coldOpen.start, 0, 'cold open starts at t=0');
    assert.ok(t.coldOpen.end >= 1.0, `cold open at least 1s (got ${t.coldOpen.end})`);
    assert.ok(t.coldOpen.end <= 3.0, `cold open at most 3s (got ${t.coldOpen.end})`);
    // The real clip is the first thing seen: its green fills the clip half (below you, "faceTop") on the first frame.
    const first = await rgbAt(r.video_path, 0, 300, 1650);
    assert.ok(first[1] > 150 && first[0] < 110 && first[2] < 110, `the clip half on the first frame should be the green clip, got ${first}`);
    // What the edit put on screen is recorded for the critic: the cold open ends a still-stretch, and it is moving footage.
    assert.ok(t.visualEvents.includes(t.coldOpen.end), 'the end of the cold open is a change of picture');
    assert.ok(t.movingWindows.some(([a, b]) => a === 0 && Math.abs(b - t.coldOpen.end) < 0.01), 'the cold open is moving footage');
    // The cold open's working files and the hit are cleaned up with the rest.
    const left = fs.readdirSync(r.dir).filter((f) => /^(clip_co|cold_split|presenter_split_co|hit\.wav)/.test(f));
    assert.deepEqual(left, [], 'cold-open working files removed after the render');
    // Which retention features the video had, for reading its numbers later.
    assert.equal(t.retention.coldOpen, true);
    assert.equal(t.retention.autoPunchIns, 0, 'auto punch-in is off by default');
    // Turning auto punch-in on, or the cold open off in Setup, makes a new render (the old one is not reused).
    const { canReuseRender, renderFingerprints } = await import('../src/media/render.js');
    const withProduction = (extra) => ({ ...settings, production: { ...settings.production, ...extra } });
    // This render has no cut-out here, so its face was not measured: a face-first render like that is made again, never reused
    // (4 Nov 2026, review M3). To test what this test is about (a changed setting makes a new render), the render is filed as a
    // measured one, the way a real cut-out would have left it.
    assert.equal(canReuseRender(db, settings, item.id), t.captionClearance?.status === 'measured', 'a render with an unmeasured face is not reused');
    db.run('UPDATE renders SET fingerprint = ?, timings_json = ? WHERE id = ?', renderFingerprints(db, settings, item.id).measured, JSON.stringify({ ...t, captionClearance: { ...t.captionClearance, status: 'measured' } }), r.id);
    assert.equal(canReuseRender(db, settings, item.id), true, 'same settings: the render is reused');
    assert.equal(canReuseRender(db, withProduction({ autoPunchIn: true }), item.id), false, 'auto punch-in on: render again');
    assert.equal(canReuseRender(db, withProduction({ coldOpen: 'off' }), item.id), false, 'cold open off in Setup: render again');
  } finally {
    db.close();
  }
});
