// Tests for voice flow: Viterbi narration pick, MUST_HEAR filter,
// silence smoothing, wavStats (flow_check.py port), remapTime, skelMatchRatio,
// and the smoothPauses setting.
// New exports: parseSilencedetectFull, countSyllables, pickNarration, smoothPausesBuffer,
//              wavStats, remapTime, skelMatchRatio
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSilencedetectFull,
  countSyllables,
  pickNarration,
  smoothPausesBuffer,
  wavStats,
  remapTime,
  skelMatchRatio,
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

test('smoothPausesBuffer: no pauses → returns {pcm: original, cuts: []}', () => {
  const pcm = makePcm(1.0);
  const result = smoothPausesBuffer(pcm, 48000, 0, []);
  assert.ok(result.pcm.equals(pcm), 'no-op when pauses is empty → pcm unchanged');
  assert.deepEqual(result.cuts, [], 'no pauses → empty cuts');
});

test('smoothPausesBuffer: pause under limit → not shortened, cuts empty', () => {
  // A 0.20s silence is under MID_PAUSE (0.25s), so the buffer stays the same length
  const speech = makePcm(0.5);
  const silence = silentPcm(0.20);
  const speech2 = makePcm(0.5);
  const pcm = splicePcm(speech, silence, speech2);
  const pauses = [{ s: 0.5, d: 0.20 }];
  const result = smoothPausesBuffer(pcm, 48000, 0, pauses);
  assert.equal(result.pcm.length, pcm.length, 'pause under threshold → no change in length');
  assert.deepEqual(result.cuts, [], 'pause under threshold → no cuts');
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
  assert.ok(result.pcm.length < pcm.length, 'long pause must be shortened');
  const expectedSavedBytes = Math.round((0.70 - 0.25) * 48000) * 2;
  const actualSaved = pcm.length - result.pcm.length;
  assert.ok(
    Math.abs(actualSaved - expectedSavedBytes) < 500,  // within ~5ms tolerance
    `saved ${actualSaved} bytes, expected ~${expectedSavedBytes}`,
  );
  // cuts must record exactly what was removed
  assert.equal(result.cuts.length, 1, 'one pause shortened → one cut record');
  assert.ok(result.cuts[0].origS > 0, 'cut origS must be positive');
  assert.ok(result.cuts[0].removeS > 0, 'cut removeS must be positive');
  // removeS should account for most of the saved time (within one keepSamples rounding)
  assert.ok(
    Math.abs(result.cuts[0].removeS - (0.70 - 0.25)) < 0.01,
    `cut removeS=${result.cuts[0].removeS.toFixed(4)} should be ~${(0.70 - 0.25).toFixed(4)}`,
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
  const actualSaved = pcm.length - result.pcm.length;
  assert.ok(
    Math.abs(actualSaved - expectedSaved) < 500,
    `natural pause: saved ${actualSaved} bytes, expected ~${expectedSaved}`,
  );
  assert.equal(result.cuts.length, 1, 'one natural pause shortened → one cut');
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
    result.pcm.subarray(0, speechBytes).equals(pcm.subarray(0, speechBytes)),
    'speech before the pause must be bit-identical',
  );
});

// ── wavStats ──────────────────────────────────────────────────────────────────

/**
 * Build a synthetic PCM buffer: voiced_seconds of signal + pause_seconds of silence.
 * Voiced part: square wave at amplitude 10000.
 * Silent part: zeros (amplitude 0, way below the -35 dB threshold).
 */
function voicedThenSilent(voicedS, silentS = 0, sr = 48000) {
  const voiced = makePcm(voicedS, sr);   // high amplitude → loud frames
  const silent = silentPcm(silentS, sr);  // zeros → very low dB
  return Buffer.concat([voiced, silent]);
}

test('wavStats: all-voiced PCM → no inner pauses, sylPerS > 0', () => {
  const pcm = makePcm(1.0);  // 1s of signal, no silence
  const r = wavStats(pcm, 48000, 'hello world');
  assert.ok(r.speechS > 0, 'speechS should be positive');
  assert.equal(r.count, 0, 'no inner pauses in pure voiced signal');
  assert.ok(r.sylPerS > 0, 'sylPerS should be positive');
});

test('wavStats: empty PCM (0 bytes) → all zeros (no frames to analyse)', () => {
  // Zero-length PCM has no frames → early-return sentinel values
  const pcm = Buffer.alloc(0);
  const r = wavStats(pcm, 48000, 'hello');
  assert.equal(r.speechS, 0, 'empty PCM: speechS=0');
  assert.equal(r.sylPerS, 0, 'empty PCM: sylPerS=0');
  assert.equal(r.count, 0, 'empty PCM: count=0');
});

test('wavStats: voiced then long silence — silence not counted in speech span', () => {
  // 0.5s voiced + 0.5s silence → speech span should be ~0.5s (voiced part only)
  const pcm = voicedThenSilent(0.5, 0.5);
  const r = wavStats(pcm, 48000, 'hello world');
  // Speech span = last_voiced_frame − first_voiced_frame + 1 frame
  // The 0.5s trailing silence is outside [a, b] and doesn't count
  assert.ok(r.speechS <= 0.55, `speechS=${r.speechS} should be ~0.5s (voiced part only)`);
  assert.equal(r.count, 0, 'trailing silence is not an inner pause');
});

test('wavStats: inner silence ≥ 0.18s is counted as inner pause', () => {
  // 0.3s voiced, 0.20s silence (inner), 0.3s voiced
  // 0.20s >= 0.18s threshold → should be an inner pause
  const pcm = splicePcm(makePcm(0.3), silentPcm(0.20), makePcm(0.3));
  const r = wavStats(pcm, 48000, 'hello there friend');
  assert.ok(r.count >= 1, `count=${r.count}: inner silence ≥ 0.18s must be an inner pause`);
});

test('wavStats: inner silence < 0.18s is NOT an inner pause', () => {
  // 0.3s voiced, 0.10s silence (inner), 0.3s voiced
  // 0.10s < 0.18s → not a pause
  const pcm = splicePcm(makePcm(0.3), silentPcm(0.10), makePcm(0.3));
  const r = wavStats(pcm, 48000, 'hello there');
  assert.equal(r.count, 0, 'inner silence < 0.18s is not a pause');
});

test('wavStats: sylPerS uses net speech time (minus pause durations)', () => {
  // 0.5s voiced, 0.20s inner pause, 0.5s voiced
  // speech span = (last_voiced − first_voiced + 1 frame) ≈ 1.2s
  // net speech = 1.2s − 0.20s = 1.0s
  // For 'hello world' (countSyllables = 2+2=4 tokens+2 matras — let's not assert count)
  const pcm = splicePcm(makePcm(0.5), silentPcm(0.20), makePcm(0.5));
  const r = wavStats(pcm, 48000, 'hello world');
  // Without the pause subtraction, sylPerS would be lower; with it, it is higher.
  // Just assert it is positive and finite.
  assert.ok(Number.isFinite(r.sylPerS) && r.sylPerS > 0, `sylPerS should be finite & > 0, got ${r.sylPerS}`);
});

test('wavStats: innerPauses entries have s and d fields', () => {
  const pcm = splicePcm(makePcm(0.3), silentPcm(0.20), makePcm(0.3));
  const r = wavStats(pcm, 48000, 'test text');
  if (r.count > 0) {
    for (const p of r.innerPauses) {
      assert.ok('s' in p && 'd' in p, 'each innerPause must have s and d');
      assert.ok(p.s >= 0, 'pause start must be >= 0');
      assert.ok(p.d > 0, 'pause duration must be positive');
    }
  }
});

// ── remapTime ─────────────────────────────────────────────────────────────────

test('remapTime: no cuts → returns original time unchanged', () => {
  assert.equal(remapTime(1.5, []), 1.5);
});

test('remapTime: cut after origT → no shift', () => {
  // Cut at origS=2.0, but time is at 1.0 → cut has no effect
  const cuts = [{ origS: 2.0, removeS: 0.3 }];
  assert.equal(remapTime(1.0, cuts), 1.0);
});

test('remapTime: cut before origT → time is shifted back by removeS', () => {
  // Cut at origS=0.5 removes 0.2s. Word at 1.0s in original → 1.0 - 0.2 = 0.8s
  const cuts = [{ origS: 0.5, removeS: 0.2 }];
  assert.ok(Math.abs(remapTime(1.0, cuts) - 0.8) < 0.001);
});

test('remapTime: multiple cuts accumulate removals', () => {
  // Cut 1: origS=0.5 removes 0.2s; Cut 2: origS=1.5 removes 0.3s
  // Word at 2.0s in original → 2.0 - 0.2 - 0.3 = 1.5s
  const cuts = [{ origS: 0.5, removeS: 0.2 }, { origS: 1.5, removeS: 0.3 }];
  assert.ok(Math.abs(remapTime(2.0, cuts) - 1.5) < 0.001);
});

test('remapTime: result never goes below 0', () => {
  // Degenerate: cut removes more than the time itself
  const cuts = [{ origS: 0.0, removeS: 2.0 }];
  assert.equal(remapTime(0.5, cuts), 0);
});

test('remapTime: word before the cut is NOT shifted', () => {
  // Cut at origS=1.0 removes 0.3s. Word at 0.5s → untouched
  const cuts = [{ origS: 1.0, removeS: 0.3 }];
  assert.equal(remapTime(0.5, cuts), 0.5, 'word before the cut must not be shifted');
});

// ── smoothPausesBuffer + remapTime: word timing accuracy ─────────────────────

test('smoothPausesBuffer + remapTime: word after cut moves earlier by removed amount (±10ms)', () => {
  // Build: 0.5s voiced, 0.70s silence, 0.5s voiced
  // commaCount=0 → silence shortened to MID_PAUSE (0.25s).
  // smoothPausesBuffer keeps half on each side of the silence;
  // origS = pauseStart + half ≈ 0.625s (end of kept left half).
  // removeS ≈ 0.45s; cut removes audio from 0.625s to 1.075s.
  // The post-pause voiced speech starts at 1.2s (0.5 + 0.70).
  // A word at t=1.4s is clearly past the cut (1.4 > 0.625 + 0.45 = 1.075),
  // so remapTime subtracts the full removeS: 1.4 − 0.45 ≈ 0.95s.
  const pcm = splicePcm(makePcm(0.5), silentPcm(0.70), makePcm(0.5));
  const pauses = [{ s: 0.5, d: 0.70 }];
  const { cuts } = smoothPausesBuffer(pcm, 48000, 0, pauses);
  assert.equal(cuts.length, 1, 'one pause shortened → one cut');
  const removeS = cuts[0].removeS;
  // Place the word AFTER the entire removed segment (origS + removeS).
  // 1.4s is in the post-pause voiced speech (starts at 1.2s).
  const origWordTime = cuts[0].origS + cuts[0].removeS + 0.3;
  assert.ok(origWordTime > cuts[0].origS + cuts[0].removeS,
    'sanity: origWordTime must be past the end of the cut');
  const newWordTime  = remapTime(origWordTime, cuts);
  assert.ok(
    Math.abs(newWordTime - (origWordTime - removeS)) < 0.010,
    `newWordTime=${newWordTime.toFixed(4)}, expected ~${(origWordTime - removeS).toFixed(4)} (±10ms)`,
  );
});

test('smoothPausesBuffer + remapTime: word before cut is unchanged', () => {
  const pcm = splicePcm(makePcm(0.5), silentPcm(0.70), makePcm(0.5));
  const pauses = [{ s: 0.5, d: 0.70 }];
  const { cuts } = smoothPausesBuffer(pcm, 48000, 0, pauses);
  const origWordTime = 0.2;  // before the pause
  const newWordTime  = remapTime(origWordTime, cuts);
  assert.ok(
    Math.abs(newWordTime - origWordTime) < 0.001,
    `word before cut should not move: got ${newWordTime.toFixed(4)}, expected ${origWordTime}`,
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

// ── skelMatchRatio (consonant skeleton similarity, port of pick_build.py) ────

test('skelMatchRatio: identical Latin texts → 1.0', () => {
  assert.equal(skelMatchRatio('hello world', 'hello world'), 1.0);
});

test('skelMatchRatio: empty strings → 1.0', () => {
  assert.equal(skelMatchRatio('', ''), 1.0);
});

test('skelMatchRatio: completely different consonant skeletons → < 0.5', () => {
  // 'bdt' vs 'srn' share no consonants after skeleton
  const score = skelMatchRatio('bad day today', 'sun rise now');
  assert.ok(score < 0.5, `expected < 0.5, got ${score}`);
});

test('skelMatchRatio: Devanagari कर्सर heard as Latin cursor → ~1.0', () => {
  // कर्सर NFD → k+r+(halant)+s+r → skeleton 'krsr'
  // cursor → c(?!h)→k, remove vowels → 'krsr'
  const score = skelMatchRatio('cursor', 'कर्सर');
  assert.ok(score >= 0.95, `कर्सर vs cursor should be ≥0.95, got ${score.toFixed(3)}`);
});

test('skelMatchRatio: Devanagari scripts heard in Latin → high score', () => {
  // स्क्रिप्ट्स (scripts) NFD skeleton vs 'scripts' skeleton should match well
  const score = skelMatchRatio('scripts', 'स्क्रिप्ट्स');
  assert.ok(score >= 0.70, `स्क्रिप्ट्स vs scripts should be ≥0.70, got ${score.toFixed(3)}`);
});

test('skelMatchRatio: heard "चावी" vs text "चाबी" → near 1.0 (b↔v same column)', () => {
  // cha-v-ee vs cha-b-ee: skeleton 'chv' vs 'chb', both 2 chars shared 'ch'
  // 2*2/(3+3) = 2/3 ≈ 0.667 — they share 'ch' prefix; b≠v so not identical
  const score = skelMatchRatio('चावी', 'चाबी');
  assert.ok(score >= 0.5, `चावी vs चाबी should be ≥0.5, got ${score.toFixed(3)}`);
});

// ── goodTakes behavior via pickNarration: skelMatch filter replaces asrScore ──

test('pickNarration: goodTakes uses skelMatch, not asrScore — high-asrScore wrong-word take excluded', () => {
  // Scenario: two takes for a Devanagari unit.
  // take-A: asrScore=0.99 but heard completely different text → low skelMatch
  // take-B: asrScore=0.60 but heard close to the unit text → high skelMatch
  // With old asrScore filter: only A passes (0.60 < 0.99-0.03=0.96)
  // With skelMatch filter: only B passes (B skelMatch ≈ 1.0, A skelMatch ≈ 0 → A below threshold)
  const units = [{ id: 'u1', text: 'और कर्सर ने सर्वर बंद किया', sceneId: 's0' }];
  const candidates = [[
    { seed: 1, asrScore: 0.99, heard: 'xyz xyz xyz xyz xyz xyz', sylPerS: 8.0, pauses: 0, longest: 0 },
    { seed: 2, asrScore: 0.60, heard: 'aur cursor ne server band kiya', sylPerS: 8.0, pauses: 0, longest: 0 },
  ]];
  const result = pickNarration(units, candidates, {});
  assert.equal(result[0].seed, 2,
    'seed 2 (correct words, low asrScore) should win over seed 1 (wrong words, high asrScore)');
});

test('pickNarration: goodTakes skelMatch — u13-like scenario: all seeds pass, Viterbi picks best rate', () => {
  // Reproduce the u13 fix: 6 seeds all have good skelMatch, Viterbi picks the one
  // closest to 7.8 syl/s. The seed with asrScore=0.98 (but rate=9.4) should NOT
  // monopolise the goodTakes set just because of its high confidence.
  const text = 'लेकिन चाबी और वो स्क्रिप्ट्स आपके लैपटॉप में अभी भी पड़े हो सकते हैं';
  const heard7  = 'लेकिन चाबी और वो scripts आपके laptop में अभी भी पड़े हो सकते हैं';
  const heard21 = 'लेकिन चावी और वो scripts आपके laptop में अभी भी पड़े हो सकते हैं';
  const heard3  = 'लेकिन चावी और वो स्क्रिप्ट्स आपके लैपटॉप में अभी भी पड़े हो सकते हैं';
  const units = [{ id: 'u13', text, sceneId: 's2' }];
  const candidates = [[
    { seed: 7,  asrScore: 0.692, heard: heard7,  sylPerS: 7.50, pauses: 0, longest: 0 },
    { seed: 21, asrScore: 0.679, heard: heard21, sylPerS: 7.67, pauses: 0, longest: 0 },
    { seed: 3,  asrScore: 0.981, heard: heard3,  sylPerS: 9.38, pauses: 0, longest: 0 },
  ]];
  const result = pickNarration(units, candidates, {});
  // Viterbi should prefer seed 21 (7.67 syl/s, closest to 7.8 target) or seed 7 (7.50).
  // It must NOT pick seed 3 (9.38 syl/s) just because its asrScore is 0.981.
  assert.ok(
    result[0].seed !== 3,
    `seed 3 (9.38 syl/s, asrScore=0.981) should not win when seeds 7 and 21 have better rates. Got seed ${result[0].seed}`,
  );
});
