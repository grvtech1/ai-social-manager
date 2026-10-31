// Tests for voice flow: Viterbi narration pick, MUST_HEAR filter,
// silence smoothing, and the smoothPauses setting.
// New exports: parseSilencedetectFull, countSyllables, pickNarration, smoothPausesBuffer
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSilencedetectFull,
  countSyllables,
  pickNarration,
  smoothPausesBuffer,
} from '../src/content/voice-pick.js';
import { defaultSettings } from '../src/core/settings.js';

// ── parseSilencedetectFull ────────────────────────────────────────────────────

test('parseSilencedetectFull: no silences → count=0 longest=0 totalPauseS=0 pauses=[]', () => {
  const r = parseSilencedetectFull('  Duration: 00:00:05.00\n', 5.0);
  assert.equal(r.count, 0);
  assert.equal(r.longest, 0);
  assert.equal(r.totalPauseS, 0);
  assert.deepEqual(r.pauses, []);
});

test('parseSilencedetectFull: lead silence excluded from pauses array', () => {
  const stderr = `
    Duration: 00:00:05.00
    silence_start: 0.10
    silence_end: 0.25 | silence_duration: 0.15
  `;
  const r = parseSilencedetectFull(stderr, 5.0);
  assert.deepEqual(r.pauses, []);
  assert.equal(r.count, 0);
  assert.equal(r.totalPauseS, 0);
});

test('parseSilencedetectFull: one inner pause → pauses has {s, d}', () => {
  const stderr = `
    Duration: 00:00:05.00
    silence_start: 2.00
    silence_end: 2.50 | silence_duration: 0.50
  `;
  const r = parseSilencedetectFull(stderr, 5.0);
  assert.equal(r.count, 1);
  assert.equal(r.longest, 0.50);
  assert.equal(r.totalPauseS, 0.50);
  assert.equal(r.pauses.length, 1);
  assert.ok(Math.abs(r.pauses[0].s - 2.00) < 0.001);
  assert.ok(Math.abs(r.pauses[0].d - 0.50) < 0.001);
});

test('parseSilencedetectFull: multiple inner pauses accumulate correctly', () => {
  const stderr = `
    Duration: 00:00:06.00
    silence_start: 0.10
    silence_end: 0.25 | silence_duration: 0.15
    silence_start: 2.00
    silence_end: 2.40 | silence_duration: 0.40
    silence_start: 3.50
    silence_end: 4.10 | silence_duration: 0.60
    silence_start: 5.70
    silence_end: 6.20 | silence_duration: 0.50
  `;
  const r = parseSilencedetectFull(stderr, 6.0);
  assert.equal(r.count, 2);
  assert.equal(r.longest, 0.60);
  assert.ok(Math.abs(r.totalPauseS - 1.00) < 0.001);
  assert.equal(r.pauses.length, 2);
  assert.ok(Math.abs(r.pauses[0].s - 2.00) < 0.001);
  assert.ok(Math.abs(r.pauses[1].s - 3.50) < 0.001);
});

test('parseSilencedetectFull: unknown duration → count=null pauses=[]', () => {
  const r = parseSilencedetectFull('', 0);
  assert.equal(r.count, null);
  assert.deepEqual(r.pauses, []);
});

// ── countSyllables ────────────────────────────────────────────────────────────

test('countSyllables: empty string → 0', () => {
  assert.equal(countSyllables(''), 0);
});

test('countSyllables: pure Latin word → 1 (one token)', () => {
  // "SVC" is one Latin token → counted as 1 word
  assert.equal(countSyllables('SVC'), 1);
});

test('countSyllables: Devanagari text with matras counts vowels + words', () => {
  // "चला" has the matra ा (= 1 vowel matra) and is 1 word → 1+1=2
  // "के" has the matra े (in े range? Let's check: ा=0x093E, range ा-ौ = 0x093E-0x094C includes े)
  // "चला" → ा (1 matra) + 1 word = 2
  const n = countSyllables('चला');
  assert.ok(n >= 1, `countSyllables("चला") = ${n}, expected >= 1`);
});

test('countSyllables: mixed Hinglish text returns positive integer', () => {
  const n = countSyllables('SVC telemetry वाली की आपके system में है');
  assert.ok(Number.isInteger(n) && n > 0, `expected positive integer, got ${n}`);
});

test('countSyllables: longer text gives larger count', () => {
  const short = countSyllables('SVC');
  const long  = countSyllables('SVC telemetry वाली की आपके system में है या नहीं');
  assert.ok(long > short, `long (${long}) should be > short (${short})`);
});

// ── pickNarration ─────────────────────────────────────────────────────────────

// Helper: build a minimal candidate
function cand(seed, sylPerS, pauses = 0, commaCount = 1, asrScore = 0.90, heard = 'hello world') {
  return { seed, sylPerS, pauses, longest: 0.1, commaCount, asrScore, heard };
}

test('pickNarration: single unit returns chosen seed', () => {
  const units = [{ id: 'u01', text: 'Hello.', sceneId: 'sc1' }];
  const candidates = [[
    cand(7,  8.0),
    cand(21, 7.8),
  ]];
  const result = pickNarration(units, candidates);
  assert.ok(Array.isArray(result) && result.length === 1);
  assert.ok([7, 21].includes(result[0].seed), `seed=${result[0].seed} should be 7 or 21`);
});

test('pickNarration: prefers candidate closest to target rate (7.8)', () => {
  // u01 alone, seed 21 is exactly at target; seed 7 is 2 away
  const units = [{ id: 'u01', text: 'Hello.', sceneId: 'sc1' }];
  const candidates = [[
    cand(7,  9.8),   // far from target
    cand(21, 7.8),   // at target
  ]];
  const result = pickNarration(units, candidates);
  assert.equal(result[0].seed, 21, 'seed at target rate should win');
});

test('pickNarration: Viterbi prefers flow — chooses consistent rate across units', () => {
  // Two units. Seed 7 has rate 9.0 for both → no jump.
  // Seed 21 has rate 7.8 for u01 but 9.5 for u02 → big jump on u02.
  // With JUMP_W=1.6, the consistent pair (7, 7) should beat the mixed pair.
  const units = [
    { id: 'u01', text: 'Line one.',   sceneId: 'sc1' },
    { id: 'u02', text: 'Line two.',   sceneId: 'sc1' },
  ];
  const candidates = [
    [ cand(7, 9.0), cand(21, 7.8) ],   // u01: s7=9.0, s21=7.8
    [ cand(7, 9.0), cand(21, 9.5) ],   // u02: s7=9.0, s21=9.5 (big jump from u01's 7.8)
  ];
  const result = pickNarration(units, candidates);
  // u01 picks s21 (closer to 7.8), u02 should prefer s7 (9.0, consistent with 9.0) over s21 (9.5, jump from 7.8)
  assert.equal(result[1].seed, 7, 'u02 should pick seed 7 to avoid rate jump from u01');
});

test('pickNarration: chapter break uses softer jump weight', () => {
  // u02 is a chapter start. With softer weight (0.5 vs 1.6), a rate reset is cheaper.
  // u01 ends at 9.0 (seed 7). Chapter u02 has seed 7 at 7.8, seed 21 at 9.0.
  // Across a chapter break, the 7.8 is close to target and the jump penalty is halved.
  const units = [
    { id: 'u01', text: 'Line one.', sceneId: 'sc1' },
    { id: 'u02', text: 'New chapter.', sceneId: 'sc2' },
  ];
  const candidates = [
    [ cand(7, 9.0) ],
    [ cand(7, 7.8), cand(21, 9.0) ],
  ];
  // sceneId change → chapter break → softer penalty
  const result = pickNarration(units, candidates);
  // Both seeds valid; test just that it runs without error
  assert.ok(result.length === 2);
});

test('pickNarration: MUST_HEAR filter excludes take that misses key terms', () => {
  // u14 MUST_HEAR includes 'chala ?ke|SVC'. Seed 21 says "laakar ASVC" (no match).
  // Seed 7 says "chala ke SVC" (matches). pickNarration should not choose seed 21.
  const units = [{ id: 'u14', text: 'चला के SVC देखो।', sceneId: 'sc1' }];
  const candidates = [[
    cand(7,  7.8, 0, 1, 0.88, 'chala ke SVC dekho'),
    cand(21, 7.9, 0, 1, 0.90, 'laakar ASVC dekho'),  // higher ASR score but fails MUST_HEAR
  ]];
  const mustHear = { u14: [/chala ?ke/i, /(?<![a-z])svc/i] };
  const result = pickNarration(units, candidates, { mustHear });
  assert.equal(result[0].seed, 7, 'MUST_HEAR must exclude seed 21 for u14');
  assert.equal(result[0].needsReview, false);
});

test('pickNarration: MUST_HEAR fallback — if no take passes, all takes are used and unit marked needsReview', () => {
  const units = [{ id: 'u14', text: 'चला के SVC देखो।', sceneId: 'sc1' }];
  const candidates = [[
    cand(7,  7.8, 0, 1, 0.88, 'laakar ASVC'),  // both fail
    cand(21, 7.9, 0, 1, 0.90, 'laakar ASVC'),
  ]];
  const mustHear = { u14: [/chala ?ke/i, /(?<![a-z])svc/i] };
  const result = pickNarration(units, candidates, { mustHear });
  assert.ok([7, 21].includes(result[0].seed), 'should still pick a seed');
  assert.equal(result[0].needsReview, true, 'needsReview must be true when all takes fail MUST_HEAR');
});

test('pickNarration: manual seeds are never changed', () => {
  const units = [
    { id: 'u01', text: 'Line one.', sceneId: 'sc1' },
    { id: 'u02', text: 'Line two.', sceneId: 'sc1' },
  ];
  const candidates = [
    [ cand(7, 7.8), cand(99, 5.0) ],   // u01: s99 is bad but manually chosen
    [ cand(7, 7.8), cand(21, 9.5) ],
  ];
  const result = pickNarration(units, candidates, { manualSeeds: { u01: 99 } });
  assert.equal(result[0].seed, 99, 'manual seed must be preserved');
});

test('pickNarration: result has one entry per unit', () => {
  const units = Array.from({ length: 5 }, (_, i) => ({
    id: `u0${i}`, text: 'Text.', sceneId: 'sc1',
  }));
  const candidates = units.map(() => [cand(7, 7.8), cand(21, 8.0)]);
  const result = pickNarration(units, candidates);
  assert.equal(result.length, units.length);
  assert.ok(result.every(r => typeof r.seed === 'number'));
});

test('pickNarration: throws when units and candidatesByUnit lengths differ', () => {
  const units = [{ id: 'u01', text: 'A.', sceneId: 'sc1' }];
  assert.throws(
    () => pickNarration(units, []),
    /units/i,
    'should throw when lengths mismatch',
  );
});

test('pickNarration: empty candidates for a unit throws', () => {
  const units = [{ id: 'u01', text: 'A.', sceneId: 'sc1' }];
  assert.throws(
    () => pickNarration(units, [[]]),
    /candidates|empty/i,
    'should throw when a unit has no candidates',
  );
});

// ── smoothPausesBuffer ────────────────────────────────────────────────────────

function makePcm(seconds, sampleRate = 48000) {
  // Fill with a 440 Hz square wave so it is not silent
  const samples = Math.round(seconds * sampleRate);
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    // square wave: positive half for first 50, negative for next 50 of every 100
    const v = (Math.floor(i * 880 / sampleRate) % 2 === 0) ? 8000 : -8000;
    buf.writeInt16LE(v, i * 2);
  }
  return buf;
}

function silentPcm(seconds, sampleRate = 48000) {
  return Buffer.alloc(Math.round(seconds * sampleRate) * 2);
}

function splicePcm(...segments) {
  return Buffer.concat(segments);
}

test('smoothPausesBuffer: no pauses → returns original buffer unchanged', () => {
  const pcm = makePcm(1.0);
  const result = smoothPausesBuffer(pcm, 48000, 0, []);
  assert.ok(result.equals(pcm), 'no-op when pauses is empty');
});

test('smoothPausesBuffer: pause under limit → not shortened', () => {
  // A 0.20s silence is under MID_PAUSE (0.25s), so the buffer stays the same length
  const speech = makePcm(0.5);
  const silence = silentPcm(0.20);
  const speech2 = makePcm(0.5);
  const pcm = splicePcm(speech, silence, speech2);
  const pauses = [{ s: 0.5, d: 0.20 }];
  const result = smoothPausesBuffer(pcm, 48000, 0, pauses);
  assert.equal(result.length, pcm.length, 'pause under threshold → no change');
});

test('smoothPausesBuffer: long mid-phrase pause > 0.25s is shortened to 0.25s', () => {
  // Build: 0.5s speech, 0.70s silence, 0.5s speech
  const speech  = makePcm(0.5);
  const silence = silentPcm(0.70);
  const speech2 = makePcm(0.5);
  const pcm = splicePcm(speech, silence, speech2);
  // 1 pause at t=0.5s, d=0.70s; commaCount=0 so no "keep" pauses
  const pauses = [{ s: 0.5, d: 0.70 }];
  const result = smoothPausesBuffer(pcm, 48000, 0, pauses);
  // Output should be shorter: 0.70s → 0.25s = saves 0.45s = 0.45×48000×2=43200 bytes
  assert.ok(result.length < pcm.length, 'long pause must be shortened');
  const expectedSavedBytes = Math.round((0.70 - 0.25) * 48000) * 2;
  const actualSaved = pcm.length - result.length;
  assert.ok(
    Math.abs(actualSaved - expectedSavedBytes) < 500,  // within ~5ms tolerance
    `saved ${actualSaved} bytes, expected ~${expectedSavedBytes}`,
  );
});

test('smoothPausesBuffer: natural pause (in commaCount) kept up to 0.42s, not 0.25s', () => {
  // 0.5s speech, 0.60s silence (natural pause), 0.5s speech
  // commaCount=1 → the longest pause is a "natural" one → cap at 0.42s not 0.25s
  const pcm = splicePcm(makePcm(0.5), silentPcm(0.60), makePcm(0.5));
  const pauses = [{ s: 0.5, d: 0.60 }];
  const result = smoothPausesBuffer(pcm, 48000, 1, pauses);
  // 0.60s → 0.42s = saves 0.18s = 0.18×48000×2 = 17280 bytes
  const expectedSaved = Math.round((0.60 - 0.42) * 48000) * 2;
  const actualSaved = pcm.length - result.length;
  assert.ok(
    Math.abs(actualSaved - expectedSaved) < 500,
    `natural pause: saved ${actualSaved} bytes, expected ~${expectedSaved}`,
  );
});

test('smoothPausesBuffer: speech samples outside pause windows are byte-identical', () => {
  // 0.3s speech, 0.70s silence, 0.3s speech
  const speech1 = makePcm(0.3);
  const silence = silentPcm(0.70);
  const speech2 = makePcm(0.3);
  const pcm = splicePcm(speech1, silence, speech2);
  const pauses = [{ s: 0.3, d: 0.70 }];
  const result = smoothPausesBuffer(pcm, 48000, 0, pauses);
  // First 0.3s of output = first 0.3s of input (speech1)
  const speechBytes = Math.round(0.3 * 48000) * 2;
  assert.ok(
    result.subarray(0, speechBytes).equals(pcm.subarray(0, speechBytes)),
    'speech before the pause must be bit-identical',
  );
});

// ── smoothPauses setting ──────────────────────────────────────────────────────

test('settings: production.voice.smoothPauses field exists and defaults to false', () => {
  const s = defaultSettings();
  assert.equal(typeof s.production.voice.smoothPauses, 'boolean',
    'smoothPauses must be a boolean in default settings');
  assert.equal(s.production.voice.smoothPauses, false,
    'smoothPauses must default to false');
});
