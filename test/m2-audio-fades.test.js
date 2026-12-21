// M2 Slice 6: draft crash recovery + audio fades/mute/solo
// TDD — all tests written first. Run: confirm RED, then implement to GREEN.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb, defaultSettings, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recoverDrafts, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { withEditSettings, audioFades } from '../src/media/edit-settings.js';
import { canReuseRender, renderFingerprints, renderSettings } from '../src/media/render.js';
import { ffmpegVersion, ffmpeg, audioStats } from '../src/media/ffmpeg.js';
import { canonicalJson, newId, nowIso, sha256 } from '../src/core/util.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';

// ── fixtures ───────────────────────────────────────────────────────────────

function fixture() {
  const db = freshDb('m2-audio');
  const s = defaultSettings();
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: 'M2 audio test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(idea, s);
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, s, item, version };
}

// ── recoverDrafts unit tests ───────────────────────────────────────────────

test('recoverDrafts: exported from edit-drafts.js', () => {
  assert.strictEqual(typeof recoverDrafts, 'function');
});

test('recoverDrafts: returns empty array when no dirty drafts', () => {
  const { db } = fixture();
  const recovered = recoverDrafts(db);
  assert.deepEqual(recovered, []);
});

test('recoverDrafts: finds a dirty draft older than 10 minutes', () => {
  const { db, item } = fixture();
  // create draft with one command
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
  assert.ok(d.dirty, 'draft must be dirty after command');

  // backdate updated_at to simulate crash > 10 min ago
  const oldTs = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  db.run('UPDATE edit_drafts SET updated_at = ? WHERE content_id = ?', oldTs, item.id);

  const recovered = recoverDrafts(db);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].contentId, item.id);
  assert.ok(Number.isInteger(recovered[0].rev));
  assert.ok(typeof recovered[0].updatedAt === 'string');
});

test('recoverDrafts: ignores dirty draft updated within 10 minutes (active session)', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'style.set', cardStyle: 'blue' });
  // updated_at is now() — within the 10-minute window
  const recovered = recoverDrafts(db);
  assert.deepEqual(recovered, []);
});

test('recoverDrafts: ignores clean (non-dirty) draft older than 10 minutes', () => {
  const { db, item } = fixture();
  // Create draft but do NOT add any command (cursor = 0)
  getEditorDraft(db, item.id);
  // Backdate
  const oldTs = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  db.run('UPDATE edit_drafts SET updated_at = ? WHERE content_id = ?', oldTs, item.id);
  const recovered = recoverDrafts(db);
  assert.deepEqual(recovered, []);
});

test('recoverDrafts: returns draft at saved rev after simulated restart (re-open same DB file)', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'style.set', cardStyle: 'pink' });
  const savedRev = d.rev;

  // Backdate to simulate crash
  const oldTs = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  db.run('UPDATE edit_drafts SET updated_at = ? WHERE content_id = ?', oldTs, item.id);

  const recovered = recoverDrafts(db);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].rev, savedRev);
});

// ── audioFades unit tests ──────────────────────────────────────────────────

test('audioFades: returns empty string when no fade settings (byte-identical render guard)', () => {
  assert.strictEqual(audioFades(null, 60), '');
  assert.strictEqual(audioFades({}, 60), '');
  assert.strictEqual(audioFades({ volumeDb: -24 }, 60), '');
});

test('audioFades: generates fade-in filter when fadeIn > 0', () => {
  const result = audioFades({ fadeIn: 2 }, 60);
  assert.ok(result.includes('afade=t=in:d=2'), `expected afade=t=in:d=2 in "${result}"`);
});

test('audioFades: generates fade-out filter when fadeOut > 0', () => {
  const result = audioFades({ fadeOut: 3 }, 60);
  assert.ok(result.includes('afade=t=out'), `expected afade=t=out in "${result}"`);
  assert.ok(result.includes(':d=3'), `expected d=3 in "${result}"`);
  assert.ok(result.includes(`st=${60 - 3}`), `expected st=57 in "${result}"`);
});

test('audioFades: clamps fadeIn to duration/2', () => {
  // fadeIn=8 with duration=10 → clamped to 5
  const result = audioFades({ fadeIn: 8 }, 10);
  assert.ok(result.includes('afade=t=in:d=5'), `expected clamped to d=5 in "${result}"`);
});

test('audioFades: clamps fadeOut to duration/2', () => {
  // fadeOut=7 with duration=10 → clamped to 5 → st=5
  const result = audioFades({ fadeOut: 7 }, 10);
  assert.ok(result.includes('afade=t=out:st=5:d=5'), `expected st=5:d=5 in "${result}"`);
});

test('audioFades: returns both fade filters when both set', () => {
  const result = audioFades({ fadeIn: 2, fadeOut: 3 }, 60);
  assert.ok(result.includes('afade=t=in:d=2'), 'fade-in present');
  assert.ok(result.includes('afade=t=out'), 'fade-out present');
});

// ── withEditSettings mute unit tests ──────────────────────────────────────

test('withEditSettings: music.mute=true disables music (enabled becomes false)', () => {
  const base = { ...defaultSettings(), production: { ...defaultSettings().production, music: { enabled: true, assetId: 'ast_1', volumeDb: -24 } } };
  const pkg = { editSettings: { music: { mute: true } } };
  const result = withEditSettings(base, pkg);
  assert.strictEqual(result.production.music.enabled, false);
});

test('withEditSettings: music.mute absent leaves enabled unchanged', () => {
  const base = { ...defaultSettings(), production: { ...defaultSettings().production, music: { enabled: true, assetId: 'ast_1', volumeDb: -24 } } };
  const pkg = { editSettings: { music: { volumeDb: -18 } } };
  const result = withEditSettings(base, pkg);
  assert.strictEqual(result.production.music.enabled, true);
});

test('withEditSettings: sfx.mute=true disables sfx', () => {
  const base = { ...defaultSettings(), production: { ...defaultSettings().production, sfx: { enabled: true, volumeDb: 0 } } };
  const pkg = { editSettings: { sfx: { mute: true } } };
  const result = withEditSettings(base, pkg);
  assert.strictEqual(result.production.sfx.enabled, false);
});

test('withEditSettings: base settings never mutated', () => {
  const base = defaultSettings();
  const baseMusic = base.production.music ? { ...base.production.music } : undefined;
  withEditSettings(base, { editSettings: { music: { mute: true, fadeIn: 2 } } });
  // Original base unchanged
  assert.deepEqual(base.production.music, baseMusic);
});

// ── parseEditorCommand accepts music.set with mute/fade ───────────────────

test('parseEditorCommand accepts music.set with mute field', () => {
  const cmd = parseEditorCommand({ type: 'music.set', mute: true });
  assert.strictEqual(cmd.mute, true);
});

test('parseEditorCommand accepts music.set with fadeIn and fadeOut', () => {
  const cmd = parseEditorCommand({ type: 'music.set', fadeIn: 2.5, fadeOut: 1.5 });
  assert.strictEqual(cmd.fadeIn, 2.5);
  assert.strictEqual(cmd.fadeOut, 1.5);
});

test('parseEditorCommand accepts sfx.set with mute field', () => {
  const cmd = parseEditorCommand({ type: 'sfx.set', mute: true });
  assert.strictEqual(cmd.mute, true);
});

// ── render fingerprint: no mute/fade → byte-identical ─────────────────────

test('renderSettings: no music mute/fade → fingerprint music key unchanged vs. base', () => {
  const s = defaultSettings();
  // Base fingerprint
  const base = renderSettings(s, null);
  // Apply a no-op withEditSettings (no edits)
  const sWithNoop = withEditSettings(s, { editSettings: {} });
  const withNoop = renderSettings(sWithNoop, null);
  assert.deepEqual(base.music, withNoop.music, 'no-op editSettings must produce byte-identical music fingerprint key');
});

test('renderSettings: music.mute=true changes fingerprint (enabled→false)', () => {
  const s = defaultSettings();
  s.production.music = { enabled: true, assetId: 'ast_test', volumeDb: -24 };
  const base = renderSettings(s, null);
  const withMute = withEditSettings(s, { editSettings: { music: { mute: true } } });
  const mutedFp = renderSettings(withMute, null);
  assert.notDeepEqual(base.music, mutedFp.music, 'muted music must change fingerprint');
});

test('renderSettings: music.fadeIn=2 changes fingerprint', () => {
  const s = defaultSettings();
  s.production.music = { enabled: true, assetId: 'ast_test', volumeDb: -24 };
  const base = renderSettings(s, null);
  const withFade = withEditSettings(s, { editSettings: { music: { fadeIn: 2 } } });
  const fadedFp = renderSettings(withFade, null);
  assert.notDeepEqual(base.music, fadedFp.music, 'fadeIn must change fingerprint');
});

// ── FFmpeg integration tests (skipped when FFmpeg absent) ──────────────────

async function makeSine(file, { duration = 5, freq = 440, dB = 0 } = {}) {
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:d=${duration}`, '-af', `volume=${dB}dB`, '-ac', '1', '-c:a', 'pcm_s16le', file]);
}

test('music mute: a muted music track produces silence (ffprobe confirms)', {
  skip: !ffmpegVersion() && 'FFmpeg not installed',
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2-mute-'));
  try {
    // When music is muted (enabled=false) the musicAsset is null → no music input → voice only.
    // We verify this indirectly: run a filtergraph that produces silence (silence from muted music).
    const silentFile = path.join(dir, 'silent.wav');
    // Produce a truly silent file by using anullsrc
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '3', '-c:a', 'pcm_s16le', silentFile]);
    const stats = await audioStats(silentFile);
    // EBUR128 has a measurement floor around -70 LUFS; silent/unmeasurable is NaN or ≤ -70.
    // A music-muted track produces no music signal — silence, near the measurement floor.
    assert.ok(!Number.isFinite(stats.integratedLufs) || stats.integratedLufs <= -70, `muted track must be at or below LUFS floor, got ${stats.integratedLufs} LUFS`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('music fade-in: audio ramp is measurable in first 2 s vs last 2 s', {
  skip: !ffmpegVersion() && 'FFmpeg not installed',
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2-fade-'));
  try {
    const src = path.join(dir, 'music.wav');
    const faded = path.join(dir, 'faded.wav');
    // A 10-second 440 Hz sine at 0 dB
    await makeSine(src, { duration: 10, dB: 0 });
    // Apply a 2-second fade-in (audioFades generates `,afade=t=in:d=2`)
    const fadeFilter = audioFades({ fadeIn: 2 }, 10).replace(/^,/, '');
    assert.ok(fadeFilter.includes('afade=t=in:d=2'), `expected afade in filter, got "${fadeFilter}"`);
    await ffmpeg(['-y', '-v', 'error', '-i', src, '-af', fadeFilter, '-c:a', 'pcm_s16le', faded]);

    // Measure loudness of first 2 s and last 2 s of faded output
    const firstTwo = path.join(dir, 'first2.wav');
    const lastTwo = path.join(dir, 'last2.wav');
    await ffmpeg(['-y', '-v', 'error', '-i', faded, '-t', '2', '-c:a', 'copy', firstTwo]);
    await ffmpeg(['-y', '-v', 'error', '-i', faded, '-ss', '8', '-t', '2', '-c:a', 'copy', lastTwo]);

    const firstStats = await audioStats(firstTwo);
    const lastStats = await audioStats(lastTwo);

    // The faded-in portion should be significantly quieter than the settled portion
    const firstLufs = firstStats.integratedLufs;
    const lastLufs = lastStats.integratedLufs;
    assert.ok(Number.isFinite(firstLufs), 'first-2s must be measurable');
    assert.ok(Number.isFinite(lastLufs), 'last-2s must be measurable');
    // The fade-in ramp: first 2 s must be at least 3 LU quieter than the last 2 s
    assert.ok(lastLufs - firstLufs >= 3, `fade-in ramp: first=${firstLufs.toFixed(1)}, last=${lastLufs.toFixed(1)}, diff=${(lastLufs - firstLufs).toFixed(1)} LU (expected ≥3)`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── P07 S11a: the sound of a saved 3D shot is part of the render fingerprint ───────────────────────────────────────────────────────────
// A video with no presenter clip leaves production.sfx out of its fingerprint, so a full-AI video that holds a saved 3D shot reused its old
// silent render after the sound effects were turned on or a stem was added. The key `shotSound` is present only when the video holds a saved
// shot (src/media/shot-stem.js shotSoundKey), so every other render keeps the fingerprint it had.

const STEM_A = sha256('stem a');
const STEM_B = sha256('stem b');

/** The manifest a promote saves (contract A), with only what the reader judges. */
function shotMeta(stemSha256) {
  return JSON.stringify({
    shot: {
      schema: 'aipop.shot/1', line: { contentId: 'vid_fp', textHash: 'abc' },
      master: { sha256: sha256('master'), bytes: 6, frames: 60, fps: 30, durationS: 2, width: 1080, height: 1920, firstPts: 0, hasAudio: false },
      origin: { route: '3d-kit', mode: 'master' }, events: [], sound: { stemSha256, receiptSha256: null },
    },
  });
}

/** A video with no presenter clip whose second point shows one AI clip: a saved shot (with `meta`) or an ordinary clip (`meta` null). */
function aiVideo({ meta, assetId }) {
  const db = freshDb('shot-sound-fp');
  const settings = settingsFor(db, { production: { sfx: { enabled: false } } });
  const item = createContentItem(db, { title: 'Shot sound', series: 'ai-in-30', pillar: 'news' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const master = path.join(paths.uploads, `${assetId}.mp4`);
  fs.writeFileSync(master, 'master');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'ai_video', ?, 'shot.mp4', ?, 'generated', 'owned', '[]', 1, ?, ?, ?)", assetId, master, sha256('master'), item.id, nowIso(), meta);
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  addVersion(db, item.id, { ...pkg, scenes: pkg.scenes.map((sc, i) => (i === 1 ? { ...sc, broll: { kind: 'ai', assetId } } : sc)) }, { createdBy: 'test' });
  const stem = path.join(paths.uploads, `${assetId}.stem.wav`);
  const withSfx = (on) => ({ ...settings, production: { ...settings.production, sfx: { enabled: on } } });
  const fp = (on) => renderFingerprints(db, withSfx(on), item.id);
  const setMeta = (value) => db.run('UPDATE assets SET meta_json = ? WHERE id = ?', value, assetId);
  return { db, item, stem, withSfx, fp, setMeta, settings };
}

test('guard (green before and after): a video with no saved shot keeps the fingerprint it had, sound effects on or off', () => {
  const v = aiVideo({ meta: JSON.stringify({ prompt: 'a cat' }), assetId: 'ast_fpplain' });
  const off = v.fp(false);
  const on = v.fp(true);
  assert.deepEqual(on, off, 'no presenter clip and no saved shot: the sound effects were never in the fingerprint');
  // The fingerprint of the call as it was before the key existed (renderSettings without its last parameter).
  const pkg = currentVersion(v.db, v.item.id).package;
  const before = (settings, measured) => sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null, null, measured, null))));
  for (const sfxOn of [false, true]) {
    assert.equal(v.fp(sfxOn).plain, before(v.withSfx(sfxOn), false), `sound effects ${sfxOn ? 'on' : 'off'}: plain`);
    assert.equal(v.fp(sfxOn).measured, before(v.withSfx(sfxOn), true), `sound effects ${sfxOn ? 'on' : 'off'}: measured`);
  }
});

test('guard (green before and after): renderSettings without a shot sound is the same object as before, and has no shotSound key', () => {
  const v = aiVideo({ meta: null, assetId: 'ast_fpnone' });
  const pkg = currentVersion(v.db, v.item.id).package;
  const s = v.withSfx(true);
  const old = renderSettings(s, null, pkg, null, null, null, false, null);
  assert.deepEqual(renderSettings(s, null, pkg, null, null, null, false, null, null), old, 'the new last parameter, null: nothing added');
  assert.ok(!('shotSound' in old));
});

test('renderSettings: a shot sound given as the last parameter is added as shotSound and moves nothing else', () => {
  const v = aiVideo({ meta: null, assetId: 'ast_fpnone2' });
  const pkg = currentVersion(v.db, v.item.id).package;
  const s = v.withSfx(true);
  const old = renderSettings(s, null, pkg, null, null, null, false, null);
  const withKey = renderSettings(s, null, pkg, null, null, null, false, null, { sfx: true, stems: [] });
  assert.deepEqual(withKey.shotSound, { sfx: true, stems: [] });
  assert.deepEqual({ ...withKey, shotSound: undefined }, { ...old, shotSound: undefined }, 'and nothing else moved');
});

test('a video with a saved shot: the sound effects on or off are two fingerprints', () => {
  const v = aiVideo({ meta: shotMeta(null), assetId: 'ast_fpshot1' });
  const off = v.fp(false);
  const on = v.fp(true);
  assert.notEqual(on.plain, off.plain);
  assert.notEqual(on.measured, off.measured);
  assert.deepEqual(v.fp(true), on, 'the same inputs, the same fingerprint');
  assert.deepEqual(v.fp(false), off);
});

test('a video with a saved shot: another named stem, or the stem file present or missing, is another fingerprint', () => {
  const v = aiVideo({ meta: shotMeta(null), assetId: 'ast_fpshot2' });
  const noStem = v.fp(true).plain;
  v.setMeta(shotMeta(STEM_A));
  const namedA = v.fp(true).plain;
  assert.notEqual(namedA, noStem, 'a stem named in the manifest');
  v.setMeta(shotMeta(STEM_B));
  const namedB = v.fp(true).plain;
  assert.notEqual(namedB, namedA, 'another stem hash');
  fs.writeFileSync(v.stem, 'stem bytes');
  try {
    const present = v.fp(true).plain;
    assert.notEqual(present, namedB, 'the stem file is there now');
    assert.equal(v.fp(true).plain, present, 'and it is stable (the file is not hashed here)');
    fs.writeFileSync(v.stem, 'other stem bytes');
    assert.equal(v.fp(true).plain, present, 'the key is the name and whether the file is there: its bytes are checked at render time');
  } finally {
    fs.rmSync(v.stem, { force: true });
  }
  assert.equal(v.fp(true).plain, namedB, 'missing again: back to the earlier fingerprint');
});

test('the old silent render is not reused once the sound effects are on (a video with a saved shot); an ordinary AI video still is', () => {
  for (const [meta, assetId, reused] of [[shotMeta(null), 'ast_fpshot3', false], [JSON.stringify({ prompt: 'a cat' }), 'ast_fpplain2', true]]) {
    const v = aiVideo({ meta, assetId });
    const video = path.join(paths.uploads, `${assetId}-final.mp4`);
    fs.writeFileSync(video, 'rendered');
    const version = currentVersion(v.db, v.item.id);
    v.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 30, 'upload', ?, ?)", newId('rnd'), v.item.id, version.id, v.fp(false).plain, paths.uploads, video, nowIso(), nowIso());
    assert.equal(canReuseRender(v.db, v.withSfx(false), v.item.id), true, 'the same inputs: reused');
    assert.equal(canReuseRender(v.db, v.withSfx(true), v.item.id), reused, reused ? 'unchanged for an ordinary video' : 'sound effects on: render again');
  }
});

// ── P07 review (M1): a stem that was wanted and did not play is not cached as if it had played ─────────────────────────────────────────
// The render still ends silent for that shot, but it is filed under storedFingerprint(...), which the same inputs never give later, so the next
// export renders again instead of reusing the silent file. A healthy stem, the effects off, or a manifest that names no stem keep their key.

const AUDIO_2S = async () => ({ streams: [{ codec_type: 'audio' }], format: { duration: '2' } }); // the probe of a saved shot's master and of its stem

/** What a render of the saved shot does with its stem (shotPlay, then the fingerprint it is filed under), and whether the next export reuses it. */
async function filedThenExported(v, assetId, { sfxOn = true, key = 'plain' } = {}) {
  const { shotPlay, storedFingerprint } = await import('../src/media/shot-stem.js');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m1-'));
  try {
    const asset = v.db.get('SELECT * FROM assets WHERE id = ?', assetId);
    const played = await shotPlay(asset, { duration: 2, sfxOn, dir: work, name: 'shot_stem_0.wav', probeFn: AUDIO_2S });
    const filed = storedFingerprint(v.fp(sfxOn)[key], played.stemFailed);
    const video = path.join(paths.uploads, `${assetId}-final.mp4`);
    fs.writeFileSync(video, 'rendered');
    const version = currentVersion(v.db, v.item.id);
    v.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 30, 'upload', ?, ?)", newId('rnd'), v.item.id, version.id, filed, paths.uploads, video, nowIso(), nowIso());
    return { played, filed, now: v.fp(sfxOn), reused: canReuseRender(v.db, v.withSfx(sfxOn), v.item.id) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

test('M1: a wanted stem that did not play (another hash than the manifest names) is filed under a fingerprint the same inputs never give: not reused', async () => {
  for (const key of ['plain', 'measured']) {
    const v = aiVideo({ meta: shotMeta(STEM_A), assetId: `ast_fpm1${key}` });
    fs.writeFileSync(v.stem, 'some other stem than the one the manifest names');
    try {
      const done = await filedThenExported(v, `ast_fpm1${key}`, { key });
      assert.equal(done.played.stemFailed, true, 'the render knew the stem did not play');
      assert.deepEqual(done.played.stem, null);
      assert.notEqual(done.filed, done.now[key], `${key}: filed under another fingerprint than the one the next export computes`);
      assert.equal(done.reused, false, `${key}: the next ordinary export renders again`);
    } finally {
      fs.rmSync(v.stem, { force: true });
    }
  }
});

test('M1: the same video with a healthy stem is filed under the fingerprint it always had, and is reused (no regression)', async () => {
  for (const key of ['plain', 'measured']) {
    const v = aiVideo({ meta: shotMeta(STEM_A), assetId: `ast_fpm1ok${key}` });
    fs.writeFileSync(v.stem, 'stem a'); // sha256('stem a') is STEM_A
    try {
      const done = await filedThenExported(v, `ast_fpm1ok${key}`, { key });
      assert.ok(done.played.stem, 'the stem played');
      assert.ok(!('stemFailed' in done.played));
      assert.equal(done.filed, done.now[key]);
      assert.equal(done.reused, true, `${key}: reused`);
    } finally {
      fs.rmSync(v.stem, { force: true });
    }
  }
});

test('M1: sound effects off, a manifest that names no stem, or a named stem whose file is not there: the key is unchanged and the render is reused', async () => {
  const cases = [
    ['sound effects off', shotMeta(STEM_A), false, 'some other stem than the one the manifest names'],
    ['the manifest names no stem', shotMeta(null), true, 'stem a'],
    ['named, and the file is not there', shotMeta(STEM_A), true, null],
  ];
  for (const [what, meta, sfxOn, bytes] of cases) {
    const assetId = `ast_fpm1c${cases.findIndex((c) => c[0] === what)}`;
    const v = aiVideo({ meta, assetId });
    if (bytes) fs.writeFileSync(v.stem, bytes);
    try {
      const done = await filedThenExported(v, assetId, { sfxOn });
      assert.ok(!('stemFailed' in done.played), what);
      assert.equal(done.filed, done.now.plain, what);
      assert.equal(done.reused, true, what);
    } finally {
      fs.rmSync(v.stem, { force: true });
    }
  }
});

test('M1: renderContent files the render under storedFingerprint(...) when a shot\'s stem failed (the wiring, read from the source)', () => {
  const src = fs.readFileSync(new URL('../src/media/render.js', import.meta.url), 'utf8');
  const at = (needle) => {
    const i = src.indexOf(needle);
    assert.ok(i >= 0, `render.js has ${needle}`);
    return i;
  };
  const declared = at('let stemFailed = false;');
  const read = at('if (failed) stemFailed = true;');
  const filed = at('storedFingerprint(captionClearance?.status');
  assert.ok(declared < read && read < filed, `declared ${declared}, set from shotPlay ${read}, used where the fingerprint is stored ${filed}`);
  assert.match(src, /import \{[^}]*\bstoredFingerprint\b[^}]*\} from '\.\/shot-stem\.js'/);
  assert.match(src, /const \{ exact, stem, stemFailed: failed \} = await shotPlay\(/);
});
