// Review fixes for feat/codex-free-production branch.
// Covers findings 1-7 from the review: Devanagari encoding, timestamp clamping,
// tools-endpoint cache, ai.local.baseUrl local-only, chooser wording, faster-whisper
// readiness-before-WAV, Wan engine note.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { checkedWhisperResult } from '../src/media/asr-faster-whisper.js';
import { LOCAL_ONLY_SETTINGS } from '../src/core/local-tools.js';
import { hearOnPc } from '../src/content/takes-job.js';
import { fetchToolsResult, resetToolsCache } from '../src/web/api-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ── Finding #1 ────────────────────────────────────────────────────────────────
// runBinary must use setEncoding('utf8') so Node's StringDecoder re-assembles
// multi-byte characters that happen to be split across two 64 KB data events.

test('runBinary: Devanagari word split across two stdout chunks decodes without U+FFFD', async (t) => {
  // Import runBinary directly; no job context needed (assertJobActive returns when there is no
  // scope, so this is safe in tests that do not start a real job).
  const { runBinary } = await import('../src/media/ffmpeg.js');

  // "नमस्ते" = 18 UTF-8 bytes.  Write 4 bytes first (splitting म mid-character),
  // then the remainder.  Without setEncoding('utf8') the result contains U+FFFD.
  const script = `
const buf = Buffer.from('\\u0928\\u092e\\u0938\\u094d\\u0924\\u0947', 'utf8');
process.stdout.write(buf.slice(0, 4));
process.stdout.write(buf.slice(4));
`;
  const { stdout } = await runBinary(process.execPath, ['-e', script], { timeoutMs: 10_000 });
  assert.equal(stdout, 'नमस्ते', 'multi-byte character must not be corrupted by chunk boundary');
  assert.ok(!stdout.includes('�'), 'no replacement character in decoded output');
});

// 28 Dec 2026: a broken character inside a good answer is the model's own (its window was full in the middle of a letter), not the
// pipe's: that word goes and the rest stays. The pipe's own fault is still found, in the raw answer (asr-faster-whisper.test.js).
test('checkedWhisperResult: a word with U+FFFD is dropped and the text is made of the words that stay', () => {
  const words = ['Aapka', 'dat\uFFFDa', 'laptop', 'par', 'safe', 'rehta', 'hai.'].map((text, i) => ({ text, start: i, end: i + 0.5 }));
  const out = checkedWhisperResult({ text: 'Aapka dat\uFFFDa laptop par safe rehta hai.', seconds: 8, words });
  assert.equal(out.text, 'Aapka laptop par safe rehta hai.');
  assert.equal(out.words.length, 6);
  assert.deepEqual(out.words[1], { text: 'laptop', start: 2, end: 2.5 }, 'the others keep their own times');
  // The 20 % rule counts it like any other bad word.
  assert.throws(() => checkedWhisperResult({ text: 'x', seconds: 8, words: words.map((w, i) => (i < 2 ? { ...w, text: '\uFFFD' } : w)) }), /too many invalid/);
});

// ── Finding #2 ────────────────────────────────────────────────────────────────
// Zero-length words must be DROPPED (not cause total rejection).
// Overlapping timestamps must be CLAMPED to the previous end.
// The whole result is rejected only when > 20 % of words are invalid.
// The failure reason must not say "no words were heard" when timestamps are wrong.

const baseResult = {
  text: 'ab cd ef gh',
  seconds: 10,
  words: [
    { text: 'ab', start: 0.1, end: 0.5 },
    { text: 'cd', start: 0.6, end: 1.0 },
    { text: 'ef', start: 1.2, end: 1.8 },
    { text: 'gh', start: 2.0, end: 2.5 },
  ],
};

test('checkedWhisperResult: zero-length word is dropped; valid words are kept', () => {
  // One zero-length word (end === start) among four: 25 % dropped — above 20 %?
  // Use 5 valid + 1 zero-length = 16.7 % dropped → below threshold, so kept.
  const words = [
    { text: 'a', start: 0.0, end: 0.4 },
    { text: 'b', start: 0.5, end: 0.9 },
    { text: 'c', start: 1.0, end: 1.4 },
    { text: 'd', start: 1.5, end: 1.9 },
    { text: 'e', start: 2.0, end: 2.4 },
    { text: 'zl', start: 3.0, end: 3.0 }, // zero-length: must be dropped, not thrown
  ];
  const out = checkedWhisperResult({ text: 'a b c d e zl', seconds: 4, words });
  assert.equal(out.words.length, 5, 'zero-length word must be dropped');
  assert.ok(!out.words.some((w) => w.text === 'zl'), 'dropped word must not appear in result');
});

test('checkedWhisperResult: overlapping timestamps are clamped to previous end, not rejected', () => {
  // word2 starts at 0.8 but word1 ends at 1.0 → start is clamped to 1.0
  const words = [
    { text: 'first', start: 0.1, end: 1.0 },
    { text: 'second', start: 0.8, end: 1.5 }, // overlap: start < previous end
    { text: 'third', start: 1.6, end: 2.0 },
  ];
  const out = checkedWhisperResult({ text: 'first second third', seconds: 3, words });
  assert.equal(out.words.length, 3, 'clamped word must be kept');
  assert.equal(out.words[1].start, 1.0, 'overlapping start must be clamped to previous end');
  assert.equal(out.words[1].end, 1.5, 'end is unchanged after clamping');
});

test('checkedWhisperResult: rejects when > 20 % of words have invalid timestamps (truthful message)', () => {
  // 3 valid + 2 zero-length = 2/5 = 40 % dropped → must throw
  const words = [
    { text: 'a', start: 0.0, end: 0.4 },
    { text: 'b', start: 0.5, end: 0.9 },
    { text: 'c', start: 1.0, end: 1.4 },
    { text: 'bad1', start: 2.0, end: 2.0 }, // zero-length
    { text: 'bad2', start: 3.0, end: 3.0 }, // zero-length
  ];
  assert.throws(
    () => checkedWhisperResult({ text: 'a b c bad1 bad2', seconds: 4, words }),
    (err) => {
      assert.match(err.message, /invalid|timestamp|dropped/i, 'message must mention invalid timestamps');
      assert.ok(!/no words were heard/i.test(err.message), 'must not blame missing speech when timestamps are at fault');
      return true;
    },
  );
});

test('checkedWhisperResult: accepts when exactly 20 % are dropped (boundary: threshold is exclusive)', () => {
  // 4 valid + 1 zero-length = 1/5 = 20 % dropped.
  // The threshold is > 20 % so exactly 20 % must pass.
  const words = [
    { text: 'a', start: 0.0, end: 0.4 },
    { text: 'b', start: 0.5, end: 0.9 },
    { text: 'c', start: 1.0, end: 1.4 },
    { text: 'd', start: 1.5, end: 1.9 },
    { text: 'zl', start: 2.5, end: 2.5 }, // zero-length → dropped (20 %)
  ];
  const out = checkedWhisperResult({ text: 'a b c d zl', seconds: 3, words });
  assert.equal(out.words.length, 4, 'exactly 20 % dropped must be accepted');
});

// ── Finding #3 ────────────────────────────────────────────────────────────────
// GET /api/production/tools must cache its result for ~60 s and allow only one
// in-flight check at a time (phone can call it on every screen load).

test('/api/production/tools: second call within TTL is served from cache (no second upstream hit)', async () => {
  resetToolsCache();
  let calls = 0;
  const mockGetModels = async () => { calls++; return { provider: 'local', keySet: true, source: 'unavailable', ready: false, models: [], note: '' }; };
  const mockGetStatus = async () => ({ ready: false, note: '' });
  const getSettings = () => settingsFor(freshDb());

  const r1 = await fetchToolsResult(getSettings, { getModels: mockGetModels, getStatus: mockGetStatus });
  const r2 = await fetchToolsResult(getSettings, { getModels: mockGetModels, getStatus: mockGetStatus });

  assert.equal(calls, 1, 'upstream must be called only once within the TTL');
  assert.equal(r1, r2, 'both calls must return the same cached object');
});

test('/api/production/tools: concurrent calls share one in-flight request', async () => {
  resetToolsCache();
  let calls = 0;
  let resolveModels;
  const mockGetModels = async () => {
    calls++;
    await new Promise((r) => { resolveModels = r; });
    return { provider: 'local', keySet: true, source: 'unavailable', ready: false, models: [], note: '' };
  };
  const mockGetStatus = async () => ({ ready: false, note: '' });
  const getSettings = () => settingsFor(freshDb());

  const p1 = fetchToolsResult(getSettings, { getModels: mockGetModels, getStatus: mockGetStatus });
  const p2 = fetchToolsResult(getSettings, { getModels: mockGetModels, getStatus: mockGetStatus });

  resolveModels();
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(calls, 1, 'concurrent calls must share one in-flight check');
  assert.equal(r1, r2, 'both callers must receive the same result');
});

// ── Finding #4 ────────────────────────────────────────────────────────────────
// ai.local.baseUrl must be in LOCAL_ONLY_SETTINGS so PUT /api/settings refuses
// to change it (a stolen session must not redirect the local AI to an attacker).

test('LOCAL_ONLY_SETTINGS includes ai.local.baseUrl', () => {
  const paths = LOCAL_ONLY_SETTINGS.map((k) => k.join('.'));
  assert.ok(
    paths.includes('ai.local.baseUrl'),
    `LOCAL_ONLY_SETTINGS must include ai.local.baseUrl; current list: ${paths.join(', ')}`,
  );
});

// ── Finding #5 ────────────────────────────────────────────────────────────────
// The Local AI chooser note must tell the creator plainly that
// Local AI handles scripts/ideas/research/AI Edit storyboard only.
// Image posts, AI Edit's own setting and AI muqabla keep their own choice.

test('ai-chooser.js Local AI model box note clarifies its scope', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/strings.js'), 'utf8');
  // Must mention the covered tasks (scripts, ideas, research, storyboard)
  assert.match(src, /script|idea|research|storyboard/i, 'Local AI note must mention what it covers');
  // Must clarify that image posts and AI muqabla use their own choice
  assert.match(src, /image post|muqabla|AI Edit/i, 'Local AI note must mention what uses its own choice');
});

// ── Finding #6 ────────────────────────────────────────────────────────────────
// When faster-whisper is selected but not installed, hearOnPc must fail BEFORE
// the WAV conversion (the expensive FFmpeg audio-extraction step).

test('hearOnPc: fails with missing_requirement before WAV conversion when faster-whisper not configured', async () => {
  const db = freshDb();
  // faster-whisper method selected, but data/local-tools.json has no Python/model paths
  const settings = settingsFor(db, { production: { timing: { method: 'faster-whisper' } } });
  // A take pointing at a non-existent file: if ffmpeg were called it would produce
  // a media_failed error (or missing_requirement for ffmpeg itself), not missing_requirement
  // for faster-whisper.  The early readiness check must throw first.
  const take = { path: '/nonexistent/recording.mp4', meta: { exclude: [] } };
  const pkg = { language: 'hindi', scenes: [{ narration: 'test line' }] };

  await assert.rejects(
    hearOnPc({ take, pkg, settings, log: () => {} }),
    (err) => {
      assert.equal(err.code, 'missing_requirement', 'must throw missing_requirement, not media_failed');
      assert.match(err.message, /whisper|faster-whisper/i, 'must mention faster-whisper');
      return true;
    },
    'hearOnPc must reject before attempting WAV conversion',
  );
  db.close();
});

// ── Finding #7 ────────────────────────────────────────────────────────────────
// In the AI clips view the Wan engine must show its own measured note
// ("experimental, ~25 min per 5 s, T4") instead of the generic
// "On trial: not tested on the free T4 yet" text.

test('ai-clips.js: Wan engine renders its own specific note, not the generic trial text', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/ai-clips.js'), 'utf8');
  // The generic trial string must no longer be the only branch for trial engines;
  // an engine with its own note (like Wan) must show it.
  // Check that the note-display logic branches on the engine note, not only on trial flag.
  assert.ok(
    src.includes('e.note') && !src.match(/e\.trial\s*\?\s*['"`]On trial: not tested/),
    'Wan engine note must be shown via e.note branch, not replaced by generic trial text',
  );
});
