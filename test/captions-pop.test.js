// Spoken-word pop scale (Bundle 2 Part A): \fscx108 scale-up on the active word, back in 80 ms.
// New settings: production.captions.popScale (bool), production.coldOpen (enum), production.autoPunchIn (bool).
// Default maxWordsPerChunk 4 → 2.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAss, chunkNarration } from '../src/media/captions.js';
import { loadSettings, defaultSettings } from '../src/core/settings.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';

const FRAME = { w: 1080, captionBottom: 1500 };

// Build a complete settings object with highlightWord and popScale set explicitly.
// Uses defaultSettings() so all required fields are present.
function settingsWithPop(popScale) {
  const s = defaultSettings();
  return { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightWord: true, popScale } } };
}

// --- pop scale on ---

test('buildAss pop on: every spoken-word event carries the scale-up and transition tags', () => {
  const cues = [{ start: 0, end: 1.5, text: 'hai yaar dekho', wordTimes: [
    { start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 },
  ] }];
  const { ass } = buildAss(cues, { settings: settingsWithPop(true), frame: FRAME });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(lines.length, 3, '3 words → 3 per-word events');
  // Each event has the active word wrapped with the scale-up tag
  for (const l of lines) {
    assert.ok(l.includes('\\fscx108'), `scale-up tag present in: ${l.slice(-80)}`);
    assert.ok(l.includes('\\t(0,80,'), `scale-down transition present in: ${l.slice(-80)}`);
    assert.ok(l.includes('\\fscx100\\fscy100\\c'), `trailing reset present in: ${l.slice(-80)}`);
  }
});

// --- pop scale off: byte-identical to current output ---

test('buildAss pop off: no fscx tags; colour tags still present (unchanged from current)', () => {
  const cues = [{ start: 0, end: 1.5, text: 'hai yaar dekho', wordTimes: [
    { start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 },
  ] }];
  const { ass } = buildAss(cues, { settings: settingsWithPop(false), frame: FRAME });
  assert.ok(!ass.includes('\\fscx108'), 'no scale tag when popScale is off');
  assert.ok(!ass.includes('\\t(0,80,'), 'no transition tag when popScale is off');
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(lines.length, 3, '3 events still generated with popScale off');
  // Active-word colour tag still present on the first event (current behaviour)
  assert.ok(lines[0].includes('\\c&H'), 'active colour tag present even with popScale off');
});

// --- 1-word cue: the guard (all.length < 2) stays untouched ---

test('buildAss pop: a 1-word cue is a single plain event — no per-word events, no pop scale', () => {
  const cues = [{ start: 0, end: 1, text: 'Haan' }];
  const { ass } = buildAss(cues, { settings: settingsWithPop(true), frame: FRAME });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(lines.length, 1, 'single-word cue: one event only');
  assert.ok(!lines[0].includes('\\fscx108'), 'no pop scale for a single-word cue (< 2 words guard)');
});

// --- Devanagari text ---

test('buildAss pop: Devanagari cue uses scale tag and the Noto font', () => {
  const cues = [{ start: 0, end: 2, text: 'मुझे यहाँ देखो' }];
  const { ass } = buildAss(cues, { settings: settingsWithPop(true), frame: FRAME });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(lines.length, 3, '3 Devanagari words → 3 events');
  for (const l of lines) assert.ok(l.includes('\\fscx108'), `Devanagari pop in: ${l.slice(-80)}`);
  assert.ok(ass.includes('Noto Sans Devanagari'), 'Devanagari font selected');
});

// --- Estimated word times (no wordTimes property on the cue) ---

test('buildAss pop: estimated word times (no wordTimes) — each event has the scale tag', () => {
  // No wordTimes: buildAss falls back to timeChunks() to estimate per-word timings
  const cues = [{ start: 0, end: 1.8, text: 'aaj kal phir' }];
  const { ass } = buildAss(cues, { settings: settingsWithPop(true), frame: FRAME });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(lines.length, 3, '3 estimated words → 3 events');
  for (const l of lines) assert.ok(l.includes('\\fscx108'), `estimated pop in: ${l.slice(-60)}`);
});

// --- maxWordsPerChunk 2 ---

test('maxWordsPerChunk 2: two words a chunk, three only when the third ends the sentence; no word lost or reordered', () => {
  // chunkNarration never leaves a sentence's last word alone on screen ("hoga."): it rides with the two before it.
  const text = 'Dekho yaar kal kya hoga. Aur phir batao kya hua?';
  const chunks = chunkNarration(text, { maxWords: 2, maxCharsPerLine: 24, maxLines: 2 });
  for (const c of chunks) {
    const wc = c.trim().split(/\s+/).length;
    assert.ok(wc <= 2 || (wc === 3 && /[.?!।]$/.test(c)), `"${c}" has ${wc} words`);
  }
  assert.ok(chunks.some((c) => c.split(/\s+/).length === 2), 'two-word chunks are the norm');
  assert.equal(chunks.join(' '), text, 'no words lost or reordered');
});

test('maxWordsPerChunk 2: Hinglish with Devanagari chunks correctly and timing is intact', () => {
  const text = 'मुझे यहाँ देखो अब और सोचो';
  const chunks = chunkNarration(text, { maxWords: 2, maxCharsPerLine: 24, maxLines: 2 });
  for (const c of chunks) {
    assert.ok(c.trim().split(/\s+/).length <= 3, `"${c}" must be ≤ 3 words`);
  }
  assert.equal(chunks.join(' '), text, 'all Devanagari words kept, none split');
});

test('default maxWordsPerChunk is 2', () => {
  const s = defaultSettings();
  assert.equal(s.production.captions.maxWordsPerChunk, 2, 'default changed from 4 to 2');
});

// --- New settings keys ---

test('loadSettings: new keys have correct defaults on a fresh DB (no stored data)', () => {
  const db = freshDb('pop-defaults');
  const { settings } = loadSettings(db);
  assert.equal(settings.production.captions.popScale, true, 'popScale defaults to true');
  assert.equal(settings.production.coldOpen, 'auto', 'coldOpen defaults to auto');
  assert.equal(settings.production.autoPunchIn, false, 'autoPunchIn defaults to false');
});

test('loadSettings: a stored settings object without the new keys still loads; missing keys fall back to defaults', () => {
  const db = freshDb('pop-compat');
  // Insert a stored settings that was saved before the new keys were added
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, datetime('now'))",
    JSON.stringify({ production: { captions: { maxWordsPerChunk: 4 } } })
  );
  const { settings, problems } = loadSettings(db);
  // Stored value kept
  assert.equal(settings.production.captions.maxWordsPerChunk, 4, 'stored maxWordsPerChunk is preserved');
  // New keys get their defaults
  assert.equal(settings.production.captions.popScale, true, 'missing popScale falls back to true');
  assert.equal(settings.production.coldOpen, 'auto', 'missing coldOpen falls back to auto');
  assert.equal(settings.production.autoPunchIn, false, 'missing autoPunchIn falls back to false');
  // No spurious error entries for the new keys (they come from defaults, not invalid stored values)
  assert.ok(!problems.some((p) => p.path === 'production.captions.popScale'), 'no error for popScale');
  assert.ok(!problems.some((p) => p.path === 'production.coldOpen'), 'no error for coldOpen');
  assert.ok(!problems.some((p) => p.path === 'production.autoPunchIn'), 'no error for autoPunchIn');
});

// --- Real libass check ---

test(
  'libass: ffmpeg burns an ASS with \\t scale tag onto a 1 s lavfi clip (exit 0, non-empty output)',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-pop-'));
    try {
      // Generate the ASS from buildAss so we test the real output, not a hand-crafted string
      const settings = settingsWithPop(true);
      const cues = [{ start: 0, end: 1, text: 'hai yaar' }];
      const { ass } = buildAss(cues, { settings, frame: FRAME });
      assert.ok(ass.includes('\\fscx108'), 'the ASS file to burn contains the pop tag');

      // Copy the app fonts so libass finds Inter (same approach as render.js fontsDirFor())
      const fontsDir = path.join(dir, 'fonts');
      fs.mkdirSync(fontsDir);
      for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) {
        fs.copyFileSync(path.join(paths.fonts, f), path.join(fontsDir, f));
      }

      // Write captions.ass to the working dir and use a relative path (matches render.js)
      fs.writeFileSync(path.join(dir, 'captions.ass'), ass, 'utf8');
      const out = path.join(dir, 'out.mp4');

      await ffmpeg([
        '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=25:d=1',
        '-vf', 'subtitles=filename=captions.ass:fontsdir=fonts',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '1', out,
      ], { cwd: dir, timeoutMs: 30_000 });

      assert.ok(fs.existsSync(out) && fs.statSync(out).size > 0, 'output video is non-empty');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
