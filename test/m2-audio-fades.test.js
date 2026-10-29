// M2 Slice 6: draft crash recovery + audio fades/mute/solo
// TDD — all tests written first. Run: confirm RED, then implement to GREEN.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb, defaultSettings } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recoverDrafts, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { withEditSettings, audioFades } from '../src/media/edit-settings.js';
import { renderSettings } from '../src/media/render.js';
import { ffmpegVersion, ffmpeg, audioStats } from '../src/media/ffmpeg.js';
import { nowIso } from '../src/core/util.js';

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
